#![cfg(test)]

use soroban_sdk::{
    testutils::Address as _,
    testutils::Ledger,
    Address, Bytes, BytesN, Env, Vec,
    contract, contractimpl,
};

use crate::{ZKPokerContract, ZKPokerContractClient};
use crate::types::*;

// ═══════════════════════════════════════════════════════
// Mock Game Hub (mirrors Stellar-Game-Studio/mock-game-hub)
// ═══════════════════════════════════════════════════════

#[contract]
pub struct MockGameHub;

#[contractimpl]
impl MockGameHub {
    pub fn start_game(
        _env: Env,
        _game_id: Address,
        _session_id: u32,
        _player1: Address,
        _player2: Address,
        _player1_points: i128,
        _player2_points: i128,
    ) {
    }

    pub fn end_game(
        _env: Env,
        _session_id: u32,
        _player1_won: bool,
    ) {
    }
}

// ═══════════════════════════════════════════════════════
// Test Helpers
// ═══════════════════════════════════════════════════════

fn dummy_proof(env: &Env) -> Bytes {
    Bytes::from_array(env, &[1u8; 32])
}

fn dummy_commitment(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0u8; 32])
}

fn dummy_nullifier(env: &Env, seed: u8) -> BytesN<32> {
    let mut arr = [0u8; 32];
    arr[0] = seed;
    BytesN::from_array(env, &arr)
}

fn make_deck(env: &Env) -> Vec<BytesN<32>> {
    let mut deck = Vec::new(env);
    for _ in 0..10 {
        deck.push_back(dummy_commitment(env));
    }
    deck
}

// ═══════════════════════════════════════════════════════
// Test: Game Lifecycle
// ═══════════════════════════════════════════════════════

#[test]
fn test_start_game() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);

    let game = client.get_game(&1u32);
    assert_eq!(game.player1, p1);
    assert_eq!(game.player2, p2);
    assert_eq!(game.player1_chips, 1000);
    assert_eq!(game.player2_chips, 1000);
    assert_eq!(game.state, Phase::Shuffle1);
    assert_eq!(game.small_blind, 10);
    assert_eq!(game.big_blind, 20);
}

#[test]
fn test_admin_functions() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);

    assert_eq!(client.get_admin(), admin);
    assert_eq!(client.get_hub(), hub_id);

    let new_admin = Address::generate(&env);
    client.set_admin(&new_admin);
    assert_eq!(client.get_admin(), new_admin);

    let new_hub = Address::generate(&env);
    client.set_hub(&new_hub);
    assert_eq!(client.get_hub(), new_hub);
}

// ═══════════════════════════════════════════════════════
// Test: Shuffle Protocol
// ═══════════════════════════════════════════════════════

#[test]
fn test_shuffle_p1() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);

    let deck = make_deck(&env);
    client.submit_shuffle_p1(&1u32, &p1, &deck, &dummy_proof(&env));

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Shuffle2);
    assert_eq!(game.current_turn, 2);
}

#[test]
fn test_shuffle_p2() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);

    let deck = make_deck(&env);
    client.submit_shuffle_p1(&1u32, &p1, &deck, &dummy_proof(&env));

    let root = dummy_commitment(&env);
    client.submit_shuffle_p2(&1u32, &p2, &deck, &root, &dummy_proof(&env));

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Committing);
}

// ═══════════════════════════════════════════════════════
// Test: Card Commitment
// ═══════════════════════════════════════════════════════

#[test]
fn test_commit_hole_cards() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);

    let deck = make_deck(&env);
    client.submit_shuffle_p1(&1u32, &p1, &deck, &dummy_proof(&env));
    client.submit_shuffle_p2(&1u32, &p2, &deck, &dummy_commitment(&env), &dummy_proof(&env));

    client.commit_hole_cards(
        &1u32, &p1,
        &dummy_commitment(&env), &dummy_commitment(&env),
        &dummy_nullifier(&env, 1), &dummy_proof(&env),
    );

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Committing);

    client.commit_hole_cards(
        &1u32, &p2,
        &dummy_commitment(&env), &dummy_commitment(&env),
        &dummy_nullifier(&env, 2), &dummy_proof(&env),
    );

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::PreFlop);
    assert_eq!(game.pot, 30);
}

// ═══════════════════════════════════════════════════════
// Macro: advance to preflop
// ═══════════════════════════════════════════════════════

fn do_advance_to_preflop(env: &Env, client: &ZKPokerContractClient, p1: &Address, p2: &Address) {
    let deck = make_deck(env);
    client.submit_shuffle_p1(&1u32, p1, &deck, &dummy_proof(env));
    client.submit_shuffle_p2(&1u32, p2, &deck, &dummy_commitment(env), &dummy_proof(env));
    client.commit_hole_cards(
        &1u32, p1,
        &dummy_commitment(env), &dummy_commitment(env),
        &dummy_nullifier(env, 1), &dummy_proof(env),
    );
    client.commit_hole_cards(
        &1u32, p2,
        &dummy_commitment(env), &dummy_commitment(env),
        &dummy_nullifier(env, 2), &dummy_proof(env),
    );
}



// ═══════════════════════════════════════════════════════
// Test: Betting Actions
// ═══════════════════════════════════════════════════════

#[test]
fn test_bet_and_call() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    // P1 (SB/dealer) raises by betting 40 more
    client.bet(&1u32, &p1, &40);

    let game = client.get_game(&1u32);
    assert_eq!(game.player1_bet, 50);
    assert_eq!(game.pot, 70);
    assert_eq!(game.current_turn, 2);

    // P2 calls
    client.call(&1u32, &p2);

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Flop);
}

#[test]
fn test_check_advances_phase() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    // P1 calls BB
    client.call(&1u32, &p1);
    assert_eq!(client.get_game(&1u32).state, Phase::Flop);

    // Reveal flop
    let values = Vec::from_array(&env, [10u32, 11, 12]);
    let suits = Vec::from_array(&env, [1u32, 2, 3]);
    client.reveal_community_cards(&1u32, &p1, &values, &suits);

    // P2 checks first (non-dealer), then P1 (dealer)
    client.check(&1u32, &p2);
    assert_eq!(client.get_game(&1u32).state, Phase::Flop);

    client.check(&1u32, &p1);
    assert_eq!(client.get_game(&1u32).state, Phase::Turn);
}

#[test]
fn test_minimum_bet_enforcement() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    let result = client.try_bet(&1u32, &p1, &5);
    assert!(result.is_err());
}

#[test]
fn test_fold() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    client.fold(&1u32, &p1);

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Complete);
    assert!(game.player2_chips > 1000);
}

// ═══════════════════════════════════════════════════════
// Test: Turn Validation
// ═══════════════════════════════════════════════════════

#[test]
fn test_not_your_turn() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    // Pre-flop: P1 acts first; P2 can't act yet
    let result = client.try_bet(&1u32, &p2, &20);
    assert!(result.is_err());
}

#[test]
fn test_player_not_in_game() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    let stranger = Address::generate(&env);
    let result = client.try_bet(&1u32, &stranger, &20);
    assert!(result.is_err());
}

// ═══════════════════════════════════════════════════════
// Test: Community Cards
// ═══════════════════════════════════════════════════════

#[test]
fn test_reveal_community_flop() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);
    client.call(&1u32, &p1);

    let values = Vec::from_array(&env, [10u32, 11, 12]);
    let suits = Vec::from_array(&env, [1u32, 2, 3]);
    client.reveal_community_cards(&1u32, &p1, &values, &suits);

    let game = client.get_game(&1u32);
    assert_eq!(game.community_values.len(), 3);
    assert_eq!(game.community_suits.len(), 3);
}

#[test]
fn test_reveal_wrong_card_count() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);
    client.call(&1u32, &p1);

    let values = Vec::from_array(&env, [10u32, 11]);
    let suits = Vec::from_array(&env, [1u32, 2]);
    let result = client.try_reveal_community_cards(&1u32, &p1, &values, &suits);
    assert!(result.is_err());
}

#[test]
fn test_reveal_invalid_card_values() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);
    client.call(&1u32, &p1);

    let values = Vec::from_array(&env, [1u32, 11, 12]);
    let suits = Vec::from_array(&env, [1u32, 2, 3]);
    let result = client.try_reveal_community_cards(&1u32, &p1, &values, &suits);
    assert!(result.is_err());
}

// ═══════════════════════════════════════════════════════
// Test: Full Game Flow
// ═══════════════════════════════════════════════════════

#[test]
fn test_full_game_p1_wins() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    client.call(&1u32, &p1);

    let fv = Vec::from_array(&env, [10u32, 11, 12]);
    let fs = Vec::from_array(&env, [1u32, 2, 3]);
    client.reveal_community_cards(&1u32, &p1, &fv, &fs);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);

    let tv = Vec::from_array(&env, [13u32]);
    let ts = Vec::from_array(&env, [4u32]);
    client.reveal_community_cards(&1u32, &p1, &tv, &ts);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);

    let rv = Vec::from_array(&env, [14u32]);
    let rs = Vec::from_array(&env, [1u32]);
    client.reveal_community_cards(&1u32, &p1, &rv, &rs);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);

    assert_eq!(client.get_game(&1u32).state, Phase::Showdown);

    client.showdown(&1u32, &p1, &4, &14, &dummy_nullifier(&env, 10), &dummy_proof(&env));
    client.showdown(&1u32, &p2, &1, &10, &dummy_nullifier(&env, 11), &dummy_proof(&env));

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Complete);
    assert_eq!(game.player1_chips, 1020);  // 980 + 40 pot
    assert_eq!(game.player2_chips, 980);   // 980 after calling
}

#[test]
fn test_showdown_tie_splits_pot() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    client.call(&1u32, &p1);

    let fv = Vec::from_array(&env, [10u32, 11, 12]);
    let fs = Vec::from_array(&env, [1u32, 2, 3]);
    client.reveal_community_cards(&1u32, &p1, &fv, &fs);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);

    let tv = Vec::from_array(&env, [13u32]);
    let ts = Vec::from_array(&env, [4u32]);
    client.reveal_community_cards(&1u32, &p1, &tv, &ts);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);

    let rv = Vec::from_array(&env, [14u32]);
    let rs = Vec::from_array(&env, [1u32]);
    client.reveal_community_cards(&1u32, &p1, &rv, &rs);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);

    client.showdown(&1u32, &p1, &4, &14, &dummy_nullifier(&env, 10), &dummy_proof(&env));
    client.showdown(&1u32, &p2, &4, &14, &dummy_nullifier(&env, 11), &dummy_proof(&env));

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::Complete);
    assert_eq!(game.player1_chips, 1000);
    assert_eq!(game.player2_chips, 1000);
}

// ═══════════════════════════════════════════════════════
// Test: Timeout
// ═══════════════════════════════════════════════════════

#[test]
fn test_timeout_claim() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    env.ledger().set_sequence_number(env.ledger().sequence() + 400);

    client.claim_timeout(&1u32, &p2);

    let game = client.get_game(&1u32);
    assert_eq!(game.state, Phase::TimedOut);
    assert_eq!(game.player2_chips, 980 + 30);  // 980 after BB + 30 pot
}

#[test]
fn test_timeout_too_early() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    env.ledger().set_sequence_number(env.ledger().sequence() + 100);

    let result = client.try_claim_timeout(&1u32, &p2);
    assert!(result.is_err());
}

#[test]
fn test_cannot_claim_own_timeout() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    env.ledger().set_sequence_number(env.ledger().sequence() + 400);

    let result = client.try_claim_timeout(&1u32, &p1);
    assert!(result.is_err());
}

// ═══════════════════════════════════════════════════════
// Test: Nullifier Replay Prevention
// ═══════════════════════════════════════════════════════

#[test]
fn test_nullifier_replay_blocked() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);

    let deck = make_deck(&env);
    client.submit_shuffle_p1(&1u32, &p1, &deck, &dummy_proof(&env));
    client.submit_shuffle_p2(&1u32, &p2, &deck, &dummy_commitment(&env), &dummy_proof(&env));

    let shared_nullifier = dummy_nullifier(&env, 42);

    client.commit_hole_cards(
        &1u32, &p1,
        &dummy_commitment(&env), &dummy_commitment(&env),
        &shared_nullifier, &dummy_proof(&env),
    );

    let result = client.try_commit_hole_cards(
        &1u32, &p2,
        &dummy_commitment(&env), &dummy_commitment(&env),
        &shared_nullifier, &dummy_proof(&env),
    );
    assert!(result.is_err());
}

// ═══════════════════════════════════════════════════════
// Test: Spectator View & Pot Query
// ═══════════════════════════════════════════════════════

#[test]
fn test_spectator_view() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    let view = client.get_spectator_view(&1u32);
    assert_eq!(view.0, Phase::PreFlop);
    assert_eq!(view.1, 30);
    assert_eq!(view.4, 990);
    assert_eq!(view.5, 980);
}

#[test]
fn test_get_pot() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    assert_eq!(client.get_pot(&1u32), 30);
}

// ═══════════════════════════════════════════════════════
// Test: Phase Progression Through All Streets
// ═══════════════════════════════════════════════════════

#[test]
fn test_full_phase_progression() {
    let env = Env::default();
    env.mock_all_auths();
    let hub_id = env.register(MockGameHub, ());
    let admin = Address::generate(&env);
    let cid = env.register(ZKPokerContract, (&admin, &hub_id));
    let client = ZKPokerContractClient::new(&env, &cid);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);

    client.start_game(&1u32, &p1, &p2, &1000, &1000, &10, &20);
    do_advance_to_preflop(&env, &client, &p1, &p2);

    assert_eq!(client.get_game(&1u32).state, Phase::PreFlop);

    client.call(&1u32, &p1);
    assert_eq!(client.get_game(&1u32).state, Phase::Flop);

    let fv = Vec::from_array(&env, [10u32, 11, 12]);
    let fs = Vec::from_array(&env, [1u32, 2, 3]);
    client.reveal_community_cards(&1u32, &p1, &fv, &fs);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);
    assert_eq!(client.get_game(&1u32).state, Phase::Turn);

    let tv = Vec::from_array(&env, [13u32]);
    let ts = Vec::from_array(&env, [4u32]);
    client.reveal_community_cards(&1u32, &p1, &tv, &ts);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);
    assert_eq!(client.get_game(&1u32).state, Phase::River);

    let rv = Vec::from_array(&env, [14u32]);
    let rs = Vec::from_array(&env, [1u32]);
    client.reveal_community_cards(&1u32, &p1, &rv, &rs);
    client.check(&1u32, &p2);
    client.check(&1u32, &p1);
    assert_eq!(client.get_game(&1u32).state, Phase::Showdown);
}
