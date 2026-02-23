#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, Address, Bytes, BytesN, Env, IntoVal, Symbol, Vec, vec,
};

mod game;
mod hub;
mod types;
mod verifier;
#[cfg(test)]
mod tests;

use game::GameEngine;
use hub::GameHubClient;
use types::*;

#[contract]
pub struct ZKPokerContract;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PokerError {
    GameNotFound = 1,
    GameAlreadyStarted = 2,
    GameFull = 3,
    NotYourTurn = 4,
    InvalidBet = 5,
    InvalidProof = 6,
    InvalidGameState = 7,
    PlayerNotInGame = 8,
    InsufficientBalance = 9,
    AlreadyJoined = 10,
    ShuffleAlreadySubmitted = 11,
    InvalidShuffle = 12,
    NullifierAlreadyUsed = 13,
    NotTimedOut = 14,
    GameAlreadyComplete = 15,
    ShowdownNotReady = 16,
    InvalidCommunityCards = 17,
}

#[contractimpl]
impl ZKPokerContract {
    // ═══════════════════════════════════════════════
    // Constructor (Game Studio pattern)
    // ═══════════════════════════════════════════════

    /// Initialize the contract with admin and Game Hub address.
    /// Called once on deployment.
    pub fn __constructor(env: Env, admin: Address, game_hub: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::GameHubAddress, &game_hub);
    }

    // ═══════════════════════════════════════════════
    // Game Lifecycle (Game Studio: start_game + end_game)
    // ═══════════════════════════════════════════════

    /// Start a new poker session between two players.
    ///
    /// Follows Game Studio pattern: calls Game Hub `start_game` to register
    /// the session and lock points before storing game state.
    ///
    /// Both players must consent (require_auth_for_args with session_id + points).
    pub fn start_game(
        env: Env,
        session_id: u32,
        player1: Address,
        player2: Address,
        player1_points: i128,
        player2_points: i128,
        small_blind: i128,
        big_blind: i128,
    ) -> Result<(), PokerError> {
        // Prevent self-play
        if player1 == player2 {
            panic!("Cannot play against yourself");
        }

        // Require auth from both players (consent to points lock)
        player1.require_auth_for_args(vec![
            &env,
            session_id.into_val(&env),
            player1_points.into_val(&env),
        ]);
        player2.require_auth_for_args(vec![
            &env,
            session_id.into_val(&env),
            player2_points.into_val(&env),
        ]);

        // Call Game Hub to register session and lock points
        let game_hub_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::GameHubAddress)
            .expect("GameHub not set");

        let game_hub = GameHubClient::new(&env, &game_hub_addr);
        game_hub.start_game(
            &env.current_contract_address(),
            &session_id,
            &player1,
            &player2,
            &player1_points,
            &player2_points,
        );

        // Create game state
        let empty_showdown = ShowdownData {
            rank: 0,
            high_card: 0,
            nullifier: BytesN::from_array(&env, &[0u8; 32]),
            submitted: false,
        };

        let game = GameState {
            player1: player1.clone(),
            player2: player2.clone(),
            player1_points,
            player2_points,
            player1_chips: player1_points,
            player2_chips: player2_points,
            small_blind,
            big_blind,
            pot: 0,
            main_pot: 0,
            side_pot: 0,
            player1_bet: 0,
            player2_bet: 0,
            state: Phase::Shuffle1, // P1 shuffles first
            current_turn: 1,
            dealer: 1,
            round_id: 1,
            last_action_ledger: env.ledger().sequence(),
            deck_commitment: BytesN::from_array(&env, &[0u8; 32]),
            intermediate_deck: Vec::new(&env),
            player1_card_commitments: Vec::new(&env),
            player2_card_commitments: Vec::new(&env),
            used_nullifiers: Vec::new(&env),
            showdown_data: Vec::from_array(&env, [empty_showdown.clone(), empty_showdown]),
            community_values: Vec::new(&env),
            community_suits: Vec::new(&env),
        };

        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "game_started"),),
            (session_id, player1, player2, player1_points, player2_points),
        );

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // Mental Poker Shuffle (enforced P1 → P2 order)
    // ═══════════════════════════════════════════════

    /// Player 1 submits first shuffle (shuffles the canonical deck)
    pub fn submit_shuffle_p1(
        env: Env,
        session_id: u32,
        player: Address,
        shuffled_deck: Vec<BytesN<32>>,
        proof: Bytes,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;

        if game.state != Phase::Shuffle1 {
            return Err(PokerError::InvalidGameState);
        }
        if game.player1 != player {
            return Err(PokerError::NotYourTurn);
        }

        // Verify shuffle proof
        if verifier::verify_shuffle_proof(&env, &proof, &game, 1).is_err() {
            return Err(PokerError::InvalidShuffle);
        }

        game.intermediate_deck = shuffled_deck.clone();
        game.state = Phase::Shuffle2;
        game.current_turn = 2;
        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "shuffle_p1"),),
            (session_id, player),
        );

        Ok(())
    }

    /// Player 2 shuffles P1's result (completes the shuffle protocol)
    pub fn submit_shuffle_p2(
        env: Env,
        session_id: u32,
        player: Address,
        _shuffled_deck: Vec<BytesN<32>>,
        deck_root: BytesN<32>,
        proof: Bytes,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;

        if game.state != Phase::Shuffle2 {
            return Err(PokerError::InvalidGameState);
        }
        if game.player2 != player {
            return Err(PokerError::NotYourTurn);
        }

        if verifier::verify_shuffle_proof(&env, &proof, &game, 2).is_err() {
            return Err(PokerError::InvalidShuffle);
        }

        game.deck_commitment = deck_root;
        game.state = Phase::Committing;
        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "shuffle_p2"),),
            (session_id, player),
        );

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // Card Commitment
    // ═══════════════════════════════════════════════

    /// Submit hole card commitments with ZK proof
    pub fn commit_hole_cards(
        env: Env,
        session_id: u32,
        player: Address,
        commitment1: BytesN<32>,
        commitment2: BytesN<32>,
        nullifier: BytesN<32>,
        proof: Bytes,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;

        if game.state != Phase::Committing {
            return Err(PokerError::InvalidGameState);
        }

        let player_num = GameEngine::get_player_num(&game, &player)?;

        // Check nullifier uniqueness
        for i in 0..game.used_nullifiers.len() {
            if game.used_nullifiers.get(i).unwrap() == nullifier {
                return Err(PokerError::NullifierAlreadyUsed);
            }
        }

        // Verify proof
        if verifier::verify_card_commitment_proof(&env, &proof, &game, player_num).is_err() {
            return Err(PokerError::InvalidProof);
        }

        // Record nullifier
        game.used_nullifiers.push_back(nullifier);

        let commitments = Vec::from_array(&env, [commitment1, commitment2]);
        if player_num == 1 {
            game.player1_card_commitments = commitments;
        } else {
            game.player2_card_commitments = commitments;
        }

        // If both players committed, start pre-flop betting
        if game.player1_card_commitments.len() == 2 && game.player2_card_commitments.len() == 2 {
            game.state = Phase::PreFlop;
            GameEngine::post_blinds(&mut game);
        }

        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "cards_committed"),),
            (session_id, player),
        );

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // Community Card Reveal
    // ═══════════════════════════════════════════════

    /// Submit community cards for the current phase.
    /// Flop: 3 cards, Turn: 1 card, River: 1 card
    pub fn reveal_community_cards(
        env: Env,
        session_id: u32,
        player: Address,
        values: Vec<u32>,
        suits: Vec<u32>,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;

        GameEngine::validate_betting_phase(&game)?;

        // Only the dealer may reveal community cards — prevents a player from
        // manipulating which cards appear on the board.
        let player_num = GameEngine::get_player_num(&game, &player)?;
        if player_num != game.dealer {
            return Err(PokerError::NotYourTurn);
        }

        let expected_count: u32 = match game.state {
            Phase::Flop => {
                if game.community_values.len() != 0 {
                    return Err(PokerError::InvalidCommunityCards);
                }
                3
            }
            Phase::Turn => {
                if game.community_values.len() != 3 {
                    return Err(PokerError::InvalidCommunityCards);
                }
                1
            }
            Phase::River => {
                if game.community_values.len() != 4 {
                    return Err(PokerError::InvalidCommunityCards);
                }
                1
            }
            _ => return Err(PokerError::InvalidGameState),
        };

        if values.len() != expected_count || suits.len() != expected_count {
            return Err(PokerError::InvalidCommunityCards);
        }

        for i in 0..expected_count {
            let v = values.get(i).unwrap();
            let s = suits.get(i).unwrap();
            if v < 2 || v > 14 || s < 1 || s > 4 {
                return Err(PokerError::InvalidCommunityCards);
            }
        }

        for i in 0..expected_count {
            game.community_values.push_back(values.get(i).unwrap());
            game.community_suits.push_back(suits.get(i).unwrap());
        }

        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "community_revealed"),),
            (session_id, game.state.clone(), values, suits),
        );

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // Betting Actions
    // ═══════════════════════════════════════════════

    /// Place a bet/raise
    pub fn bet(
        env: Env,
        session_id: u32,
        player: Address,
        amount: i128,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;
        GameEngine::validate_turn(&game, &player)?;
        GameEngine::validate_betting_phase(&game)?;

        let player_num = GameEngine::get_player_num(&game, &player)?;
        GameEngine::validate_bet(&game, player_num, amount)?;

        GameEngine::handle_all_in(&mut game, player_num, amount);

        GameEngine::switch_turn(&mut game);
        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "bet_placed"),),
            (session_id, player, amount, game.pot),
        );

        Ok(())
    }

    /// Call (match the current bet)
    pub fn call(env: Env, session_id: u32, player: Address) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;
        GameEngine::validate_turn(&game, &player)?;
        GameEngine::validate_betting_phase(&game)?;

        let player_num = GameEngine::get_player_num(&game, &player)?;
        let call_amount = if player_num == 1 {
            game.player2_bet - game.player1_bet
        } else {
            game.player1_bet - game.player2_bet
        };

        if call_amount <= 0 {
            return Err(PokerError::InvalidBet);
        }

        GameEngine::handle_all_in(&mut game, player_num, call_amount);
        GameEngine::advance_phase(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "call_made"),),
            (session_id, player, call_amount, game.pot),
        );

        Ok(())
    }

    /// Check (pass without betting, only if bets are equal)
    pub fn check(env: Env, session_id: u32, player: Address) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;
        GameEngine::validate_turn(&game, &player)?;
        GameEngine::validate_betting_phase(&game)?;

        let player_num = GameEngine::get_player_num(&game, &player)?;

        if game.player1_bet != game.player2_bet {
            return Err(PokerError::InvalidBet);
        }

        // Phase advances when the second player to act checks
        let second_to_act = if game.state == Phase::PreFlop {
            if game.dealer == 1 { 2 } else { 1 }
        } else {
            game.dealer
        };

        GameEngine::switch_turn(&mut game);

        if player_num == second_to_act {
            GameEngine::advance_phase(&env, &mut game);
        }

        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "check_made"),),
            (session_id, player),
        );

        Ok(())
    }

    /// Fold (forfeit the hand)
    pub fn fold(env: Env, session_id: u32, player: Address) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;
        GameEngine::validate_turn(&game, &player)?;
        GameEngine::validate_betting_phase(&game)?;

        let player_num = GameEngine::get_player_num(&game, &player)?;
        GameEngine::resolve_fold(&mut game, player_num);

        // Report to Game Hub
        let winner_is_p1 = player_num == 2;
        Self::report_end_game(&env, session_id, winner_is_p1);

        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "player_folded"),),
            (session_id, player, winner_is_p1),
        );

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // Showdown (with reveal proof + nullifier)
    // ═══════════════════════════════════════════════

    /// Submit showdown proof (proves hole cards match commitments)
    pub fn showdown(
        env: Env,
        session_id: u32,
        player: Address,
        claimed_rank: u32,
        high_card: u32,
        nullifier: BytesN<32>,
        proof: Bytes,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;

        if game.state != Phase::Showdown {
            return Err(PokerError::InvalidGameState);
        }

        let player_num = GameEngine::get_player_num(&game, &player)?;

        // Check nullifier uniqueness
        for i in 0..game.used_nullifiers.len() {
            if game.used_nullifiers.get(i).unwrap() == nullifier {
                return Err(PokerError::NullifierAlreadyUsed);
            }
        }

        // Verify proof
        if verifier::verify_reveal_proof(&env, &proof, &game, player_num, claimed_rank, high_card)
            .is_err()
        {
            return Err(PokerError::InvalidProof);
        }

        game.used_nullifiers.push_back(nullifier.clone());

        // Store showdown data
        let sd = ShowdownData {
            rank: claimed_rank,
            high_card,
            nullifier,
            submitted: true,
        };

        let index = if player_num == 1 { 0u32 } else { 1u32 };
        game.showdown_data.set(index, sd);

        env.events().publish(
            (Symbol::new(&env, "showdown_submitted"),),
            (session_id, player, claimed_rank, high_card),
        );

        // If both players submitted, resolve
        let p1_sd = game.showdown_data.get(0).unwrap();
        let p2_sd = game.showdown_data.get(1).unwrap();

        if p1_sd.submitted && p2_sd.submitted {
            let result = GameEngine::resolve_showdown(&mut game);
            let winner_is_p1 = result == 1;
            Self::report_end_game(&env, session_id, winner_is_p1);

            env.events().publish(
                (Symbol::new(&env, "game_resolved"),),
                (session_id, result, game.player1_chips, game.player2_chips),
            );
        }

        GameEngine::touch(&env, &mut game);
        GameEngine::store_game(&env, session_id, &game);

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // Timeout / Anti-Stall
    // ═══════════════════════════════════════════════

    /// Claim pot if opponent has timed out
    pub fn claim_timeout(
        env: Env,
        session_id: u32,
        player: Address,
    ) -> Result<(), PokerError> {
        player.require_auth();
        let mut game = GameEngine::load_game(&env, session_id)?;

        if game.state == Phase::Complete || game.state == Phase::TimedOut {
            return Err(PokerError::GameAlreadyComplete);
        }

        if !GameEngine::check_timeout(&env, &game) {
            return Err(PokerError::NotTimedOut);
        }

        let player_num = GameEngine::get_player_num(&game, &player)?;

        // The caller must NOT be the one whose turn it is (they're claiming opponent timed out)
        if game.current_turn == player_num {
            return Err(PokerError::NotYourTurn);
        }

        if player_num == 1 {
            game.player1_chips += game.pot;
        } else {
            game.player2_chips += game.pot;
        }

        game.pot = 0;
        game.state = Phase::TimedOut;
        let winner_is_p1 = player_num == 1;

        Self::report_end_game(&env, session_id, winner_is_p1);
        GameEngine::store_game(&env, session_id, &game);

        env.events().publish(
            (Symbol::new(&env, "timeout_claimed"),),
            (session_id, player),
        );

        Ok(())
    }

    // ═══════════════════════════════════════════════
    // View Functions
    // ═══════════════════════════════════════════════

    /// Get full game state
    pub fn get_game(env: Env, session_id: u32) -> Result<GameState, PokerError> {
        GameEngine::load_game(&env, session_id)
    }

    /// Get spectator-safe game view
    pub fn get_spectator_view(
        env: Env,
        session_id: u32,
    ) -> Result<(Phase, i128, Vec<u32>, Vec<u32>, i128, i128, u32), PokerError> {
        let game = GameEngine::load_game(&env, session_id)?;
        Ok((
            game.state,
            game.pot,
            game.community_values,
            game.community_suits,
            game.player1_chips,
            game.player2_chips,
            game.current_turn,
        ))
    }

    /// Get pot size
    pub fn get_pot(env: Env, session_id: u32) -> Result<i128, PokerError> {
        let game = GameEngine::load_game(&env, session_id)?;
        Ok(game.pot)
    }

    /// Check if timeout is available
    pub fn check_timeout_available(env: Env, session_id: u32) -> Result<bool, PokerError> {
        let game = GameEngine::load_game(&env, session_id)?;
        Ok(GameEngine::check_timeout(&env, &game))
    }

    // ═══════════════════════════════════════════════
    // Admin Functions (Game Studio pattern)
    // ═══════════════════════════════════════════════

    pub fn get_admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("Admin not set")
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("Admin not set");
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
    }

    /// Register the deployed ShuffleVerifier contract address.
    /// Must be called by the admin after both contracts are deployed.
    /// The shuffle proof verification will cross-call this contract.
    pub fn set_shuffle_verifier(env: Env, verifier_addr: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("Admin not set");
        admin.require_auth();
        env.storage()
            .instance()
            .set(&verifier::SHUFFLE_VERIFIER_KEY, &verifier_addr);
    }

    pub fn get_hub(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::GameHubAddress)
            .expect("GameHub not set")
    }

    pub fn set_hub(env: Env, new_hub: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("Admin not set");
        admin.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::GameHubAddress, &new_hub);
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("Admin not set");
        admin.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
    }

    // ═══════════════════════════════════════════════
    // Internal: Game Hub End Game Report
    // ═══════════════════════════════════════════════

    fn report_end_game(env: &Env, session_id: u32, player1_won: bool) {
        let game_hub_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::GameHubAddress)
            .expect("GameHub not set");
        let game_hub = GameHubClient::new(env, &game_hub_addr);
        game_hub.end_game(&session_id, &player1_won);
    }
}
