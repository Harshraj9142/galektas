use soroban_sdk::{contracttype, Address, BytesN, Vec};

/// Storage TTL in ledgers (~30 days at 5s/ledger)
/// Game Studio mandates temporary storage with 30-day TTL
pub const STORAGE_TTL: u32 = 518_400;

// ═══════════════════════════════════════════════
// Game Phases
// ═══════════════════════════════════════════════

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Phase {
    Waiting,
    Shuffle1,
    Shuffle2,
    Committing,
    PreFlop,
    Flop,
    Turn,
    River,
    Showdown,
    Complete,
    TimedOut,
}

// ═══════════════════════════════════════════════
// Showdown Data (per player)
// ═══════════════════════════════════════════════

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ShowdownData {
    pub rank: u32,
    pub high_card: u32,
    pub nullifier: BytesN<32>,
    pub submitted: bool,
}

// ═══════════════════════════════════════════════
// Game State
// ═══════════════════════════════════════════════

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GameState {
    // Players
    pub player1: Address,
    pub player2: Address,

    // Points (for Game Hub)
    pub player1_points: i128,
    pub player2_points: i128,

    // Chip stacks (internal poker accounting)
    pub player1_chips: i128,
    pub player2_chips: i128,

    // Blinds
    pub small_blind: i128,
    pub big_blind: i128,

    // Pot
    pub pot: i128,
    pub main_pot: i128,
    pub side_pot: i128,
    pub player1_bet: i128,
    pub player2_bet: i128,

    // Game state
    pub state: Phase,
    pub current_turn: u32,
    pub dealer: u32,
    pub round_id: u32,

    // Timing
    pub last_action_ledger: u32,

    // ZK data
    pub deck_commitment: BytesN<32>,
    pub intermediate_deck: Vec<BytesN<32>>,
    pub player1_card_commitments: Vec<BytesN<32>>,
    pub player2_card_commitments: Vec<BytesN<32>>,
    pub used_nullifiers: Vec<BytesN<32>>,

    // Showdown
    pub showdown_data: Vec<ShowdownData>,

    // Community cards
    pub community_values: Vec<u32>,
    pub community_suits: Vec<u32>,
}

// ═══════════════════════════════════════════════
// Storage Keys
// ═══════════════════════════════════════════════

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Game(u32),          // Game state by session_id
    GameHubAddress,     // Game Hub contract address (instance storage)
    Admin,              // Admin address (instance storage)
}
