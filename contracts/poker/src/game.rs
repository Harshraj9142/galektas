use soroban_sdk::{Address, Env};

use crate::types::*;
use crate::PokerError;

/// Game Engine — core poker logic, storage, and validation
///
/// Follows Game Studio pattern: temporary storage with TTL extension on every write.
pub struct GameEngine;

impl GameEngine {
    // ─────────────────────────────────────────
    // Storage (Temporary with TTL per Game Studio)
    // ─────────────────────────────────────────

    pub fn load_game(env: &Env, session_id: u32) -> Result<GameState, PokerError> {
        let key = DataKey::Game(session_id);
        env.storage()
            .temporary()
            .get(&key)
            .ok_or(PokerError::GameNotFound)
    }

    pub fn store_game(env: &Env, session_id: u32, game: &GameState) {
        let key = DataKey::Game(session_id);
        env.storage().temporary().set(&key, game);
        env.storage()
            .temporary()
            .extend_ttl(&key, STORAGE_TTL, STORAGE_TTL);
    }

    // ─────────────────────────────────────────
    // Validation
    // ─────────────────────────────────────────

    pub fn get_player_num(game: &GameState, player: &Address) -> Result<u32, PokerError> {
        if game.player1 == *player {
            Ok(1)
        } else if game.player2 == *player {
            Ok(2)
        } else {
            Err(PokerError::PlayerNotInGame)
        }
    }

    pub fn validate_turn(game: &GameState, player: &Address) -> Result<u32, PokerError> {
        let player_num = Self::get_player_num(game, player)?;
        if game.current_turn != player_num {
            return Err(PokerError::NotYourTurn);
        }
        Ok(player_num)
    }

    pub fn validate_betting_phase(game: &GameState) -> Result<(), PokerError> {
        match game.state {
            Phase::PreFlop | Phase::Flop | Phase::Turn | Phase::River => Ok(()),
            _ => Err(PokerError::InvalidGameState),
        }
    }

    pub fn switch_turn(game: &mut GameState) {
        game.current_turn = if game.current_turn == 1 { 2 } else { 1 };
    }

    // ─────────────────────────────────────────
    // Blinds
    // ─────────────────────────────────────────

    pub fn post_blinds(game: &mut GameState) {
        // Dealer (P1) posts SB, P2 posts BB
        let sb = game.small_blind;
        let bb = game.big_blind;

        game.player1_chips -= sb;
        game.player1_bet = sb;
        game.player2_chips -= bb;
        game.player2_bet = bb;
        game.pot = sb + bb;

        // SB (dealer) acts first pre-flop in heads-up
        game.current_turn = 1;
    }

    // ─────────────────────────────────────────
    // Bet Validation
    // ─────────────────────────────────────────

    /// Validate that a bet/raise meets minimum requirements.
    /// A bet must push total above opponent's bet, and raise portion >= big_blind
    /// (unless going all-in for less).
    pub fn validate_bet(
        game: &GameState,
        player_num: u32,
        amount: i128,
    ) -> Result<i128, PokerError> {
        let player_chips = if player_num == 1 {
            game.player1_chips
        } else {
            game.player2_chips
        };

        if amount <= 0 {
            return Err(PokerError::InvalidBet);
        }

        if amount > player_chips {
            return Err(PokerError::InsufficientBalance);
        }

        let opponent_bet = if player_num == 1 { game.player2_bet } else { game.player1_bet };
        let player_bet = if player_num == 1 { game.player1_bet } else { game.player2_bet };
        let new_total = player_bet + amount;

        if new_total <= opponent_bet {
            return Err(PokerError::InvalidBet);
        }

        let raise_portion = new_total - opponent_bet;
        if raise_portion < game.big_blind && amount < player_chips {
            return Err(PokerError::InvalidBet);
        }

        Ok(amount)
    }

    // ─────────────────────────────────────────
    // Side Pot Logic
    // ─────────────────────────────────────────

    pub fn handle_all_in(game: &mut GameState, player_num: u32, amount: i128) -> i128 {
        let player_chips = if player_num == 1 {
            game.player1_chips
        } else {
            game.player2_chips
        };

        let effective = if amount > player_chips {
            player_chips
        } else {
            amount
        };

        if player_num == 1 {
            game.player1_chips -= effective;
            game.player1_bet += effective;
        } else {
            game.player2_chips -= effective;
            game.player2_bet += effective;
        }

        game.pot += effective;
        effective
    }



    // ─────────────────────────────────────────
    // Phase Advancement
    // ─────────────────────────────────────────

    pub fn advance_phase(env: &Env, game: &mut GameState) {
        game.state = match game.state {
            Phase::PreFlop => Phase::Flop,
            Phase::Flop => Phase::Turn,
            Phase::Turn => Phase::River,
            Phase::River => Phase::Showdown,
            _ => return,
        };

        // Reset bets for new street
        game.player1_bet = 0;
        game.player2_bet = 0;

        // Post-flop: non-dealer (P2) acts first
        game.current_turn = 2;

        let _ = env; // Used for potential future event emission
    }

    // ─────────────────────────────────────────
    // Showdown
    // ─────────────────────────────────────────

    /// Resolve showdown after both players submit.
    /// Returns: 0 = tie, 1 = player1 wins, 2 = player2 wins
    ///
    /// Heads-up simplification: winner takes entire pot, ties split evenly.
    /// Side pots are not needed in heads-up since there's only one opponent.
    pub fn resolve_showdown(game: &mut GameState) -> u32 {
        let p1 = &game.showdown_data.get(0).unwrap();
        let p2 = &game.showdown_data.get(1).unwrap();

        let result = if p1.rank > p2.rank {
            1u32
        } else if p2.rank > p1.rank {
            2u32
        } else if p1.high_card > p2.high_card {
            1u32
        } else if p2.high_card > p1.high_card {
            2u32
        } else {
            0u32 // Tie
        };

        let total_pot = game.pot;

        match result {
            1 => {
                game.player1_chips += total_pot;
            }
            2 => {
                game.player2_chips += total_pot;
            }
            _ => {
                // Tie — split pot evenly, remainder to P1 (convention)
                let half = total_pot / 2;
                let remainder = total_pot - half * 2;
                game.player1_chips += half + remainder;
                game.player2_chips += half;
            }
        }

        game.pot = 0;
        game.main_pot = 0;
        game.side_pot = 0;
        game.state = Phase::Complete;

        result
    }

    // ─────────────────────────────────────────
    // Fold Resolution
    // ─────────────────────────────────────────

    /// Resolve a fold: winner takes the entire pot (heads-up).
    pub fn resolve_fold(game: &mut GameState, folder_num: u32) {
        let winner_num = if folder_num == 1 { 2u32 } else { 1u32 };

        if winner_num == 1 {
            game.player1_chips += game.pot;
        } else {
            game.player2_chips += game.pot;
        }

        game.pot = 0;
        game.main_pot = 0;
        game.side_pot = 0;
        game.state = Phase::Complete;
    }

    // ─────────────────────────────────────────
    // Timeout
    // ─────────────────────────────────────────

    pub fn touch(env: &Env, game: &mut GameState) {
        game.last_action_ledger = env.ledger().sequence();
    }

    pub fn check_timeout(env: &Env, game: &GameState) -> bool {
        let elapsed = env.ledger().sequence() - game.last_action_ledger;
        elapsed > 360 // ~30 minutes at 5s/ledger
    }
}
