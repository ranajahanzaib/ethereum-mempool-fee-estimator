use analytics::{AnalyticsError, AnalyticsStore, Resolution};
use duckdb::Connection;
use std::sync::Arc;
use tempfile::tempdir;

fn snapshot() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempdir().unwrap();
    let path = dir.path().join("analytics.duckdb");
    let connection = Connection::open(&path).unwrap();
    connection
        .execute_batch(
            "
        CREATE TABLE summary_second (
            bucket BIGINT, chain_id VARCHAR, observation_date DATE,
            observed_transactions BIGINT, included_transactions BIGINT,
            unknown_outcome_transactions BIGINT, ambiguous_delay_transactions BIGINT,
            nonnegative_delay_count BIGINT, mean_delay_ms DOUBLE,
            delay_p50_ms DOUBLE, delay_p90_ms DOUBLE,
            first_observed_at_ms BIGINT, last_observed_at_ms BIGINT
        );
        INSERT INTO summary_second VALUES
          (0, '1', DATE '1970-01-01', 3, 2, 1, 0, 2, 15, 15, 19, 0, 900),
          (1000, '1', DATE '1970-01-01', 1, 0, 1, 0, 0, NULL, NULL, NULL, 1000, 1000),
          (1000, '2', DATE '1970-01-01', 1, 1, 0, 0, 1, 10, 10, 10, 1001, 1001);
        CREATE TABLE summary_minute AS SELECT * FROM summary_second;
        CREATE TABLE summary_hour AS SELECT * FROM summary_second;
        CREATE TABLE summary_day AS SELECT * FROM summary_second;
        CREATE TABLE summary_block AS SELECT * FROM summary_second;
        CREATE TABLE replay_events (
            bucket BIGINT, event_kind VARCHAR, tx_type VARCHAR, fee_band VARCHAR,
            event_count BIGINT, included_count BIGINT, unknown_count BIGINT, ambiguous_count BIGINT
        );
        INSERT INTO replay_events VALUES
          (60000, 'arrival', '2', '1_to_5_gwei', 4, 3, 1, 0),
          (60000, 'inclusion', '2', '1_to_5_gwei', 2, 2, 0, 0),
          (120000, 'arrival', '0', 'unknown', 1, 1, 0, 1);
        CREATE TABLE replay_blocks (
            timestamp_ms BIGINT, block_number BIGINT, observed_transactions BIGINT, chain_count BIGINT
        );
        INSERT INTO replay_blocks VALUES (120000, 10, 2, 1), (180000, 11, 1, 1);
    ",
        )
        .unwrap();
    drop(connection);
    (dir, path)
}

#[test]
fn replay_queries_filter_dates_types_and_events_with_bounds() {
    let (_dir, path) = snapshot();
    let store = AnalyticsStore::open(path, 1).unwrap();
    let periods = store.replay_periods().unwrap();
    assert_eq!(periods.len(), 1);
    assert_eq!(periods[0].date, "1970-01-01");
    let (rows, truncated) = store
        .replay_events(0, 180_000, Some("arrival"), Some("2"), 10)
        .unwrap();
    assert!(!truncated);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].event_count, 4);
    let (blocks, _) = store.replay_blocks(100_000, 200_000, 10).unwrap();
    assert_eq!(blocks[0].block_number, 10);
    assert!(
        store
            .replay_events(0, 6 * 60 * 60 * 1_000 + 1, None, None, 10)
            .is_err()
    );
    assert!(
        store
            .replay_events(
                0,
                1000,
                Some("arrival'; DROP TABLE replay_events; --"),
                None,
                10
            )
            .is_err()
    );
}

#[test]
fn queries_are_bounded_filtered_and_truncated() {
    let (_dir, path) = snapshot();
    let store = AnalyticsStore::open(path, 2).unwrap();
    let result = store.query(Resolution::Second, 0, 2000, None, 2).unwrap();
    assert!(result.truncated);
    assert_eq!(result.rows.len(), 2);
    assert_eq!(result.rows[0].observed_transactions, 3);
    assert_eq!(result.rows[1].mean_delay_ms, None);
    let filtered = store
        .query(Resolution::Second, 1000, 2000, Some("2"), 10)
        .unwrap();
    assert!(!filtered.truncated);
    assert_eq!(filtered.rows[0].chain_id.as_deref(), Some("2"));
    assert!(
        store
            .query(Resolution::Second, 0, 2000, Some("' OR 1=1 --"), 10)
            .unwrap()
            .rows
            .is_empty()
    );
    assert!(matches!(
        store.query(Resolution::Block, 0, 10001, None, 1),
        Err(AnalyticsError::InvalidQuery(_))
    ));
    assert!(store.query(Resolution::Day, 3, 2, None, 1).is_err());
    assert!(store.query(Resolution::Day, 0, 1, None, 0).is_err());
}

#[test]
fn queries_can_run_concurrently_on_read_only_connections() {
    let (_dir, path) = snapshot();
    let store = Arc::new(AnalyticsStore::open(path, 2).unwrap());
    let workers: Vec<_> = (0..8)
        .map(|_| {
            let store = Arc::clone(&store);
            std::thread::spawn(move || {
                for _ in 0..5 {
                    assert_eq!(
                        store
                            .query(Resolution::Second, 0, 2000, None, 10)
                            .unwrap()
                            .rows
                            .len(),
                        3
                    );
                }
            })
        })
        .collect();
    for worker in workers {
        worker.join().unwrap();
    }
}

#[test]
fn rejects_missing_incompatible_and_invalid_snapshots() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("missing.duckdb");
    assert!(matches!(
        AnalyticsStore::open(&path, 1),
        Err(AnalyticsError::MissingSnapshot(_))
    ));
    assert!(matches!(
        AnalyticsStore::open(&path, 0),
        Err(AnalyticsError::InvalidPoolSize)
    ));
    drop(Connection::open(&path).unwrap());
    assert!(matches!(
        AnalyticsStore::open(&path, 1),
        Err(AnalyticsError::Database(_))
    ));
}
