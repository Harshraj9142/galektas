use soroban_sdk::{contractclient, Address, Env};

/// Stellar Game Hub Integration
///
/// Follows the Game Studio pattern: every game must call `start_game`
/// and `end_game` on the Game Hub contract.
/// Testnet Hub: CB4VZAT2U3UC6XFK3N23SKRF2NDCMP3QHJYMCHHFMZO7MRQO6DQ2EMYG

#[contractclient(name = "GameHubClient")]
pub trait GameHub {
    fn start_game(
        env: Env,
        game_id: Address,
        session_id: u32,
        player1: Address,
        player2: Address,
        player1_points: i128,
        player2_points: i128,
    );

    fn end_game(env: Env, session_id: u32, player1_won: bool);
}
