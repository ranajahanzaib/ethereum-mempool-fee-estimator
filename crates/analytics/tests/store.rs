use analytics::{AnalyticsError, AnalyticsStore, HistoryRange, Resolution, TransactionFilter};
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
        CREATE TABLE pressure_events (bucket BIGINT, kind VARCHAR, fee_band INTEGER, tx_type VARCHAR,
            chain_id VARCHAR DEFAULT '1',
            source VARCHAR, records BIGINT, gas DOUBLE, gas_known BIGINT);
        INSERT INTO pressure_events (bucket, kind, fee_band, tx_type, source, records, gas, gas_known) VALUES
          (60000, 'arrival', 6, '2', 'observer', 4, 84000, 4),
          (60000, 'inclusion', 6, '2', 'observer', 2, 42000, 2),
          (120000, 'arrival', 0, '0', 'unknown', 1, 0, 0);
        CREATE TABLE transactions (
            chain_id VARCHAR, tx_hash VARCHAR, observed_at_ms BIGINT, original_observed_at_ms BIGINT,
            sender VARCHAR, recipient VARCHAR, nonce VARCHAR, tx_type VARCHAR, gas_price_wei VARCHAR,
            max_fee_wei VARCHAR, priority_fee_wei VARCHAR, gas_limit VARCHAR, value_wei VARCHAR,
            known_base_fee_wei VARCHAR, base_fee_available_at_ms BIGINT, fee_cap_wei VARCHAR,
            observation_count BIGINT, source_count BIGINT, block_conflict BOOLEAN, block_number BIGINT,
            block_timestamp_ms BIGINT, original_delay_ms BIGINT, duration_lower_bound_ms BIGINT,
            outcome VARCHAR, timing_quality VARCHAR, label_quality VARCHAR
        );
        CREATE TABLE transaction_observations (
            chain_id VARCHAR, tx_hash VARCHAR, observed_at_ms BIGINT, original_observed_at_ms BIGINT,
            source VARCHAR, block_number BIGINT, block_timestamp_ms BIGINT, original_delay_ms BIGINT
        );
        CREATE TABLE data_metadata (manifest VARCHAR);
        INSERT INTO data_metadata VALUES ('{\"format_version\":5,\"valid_observation_rows\":5}');
        INSERT INTO transactions VALUES
          ('1', '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 60000, 60000,
           'sender', NULL, '1', '2', NULL, '100', '10', '21000', NULL, NULL, NULL, '100',
           2, 2, false, 10, 61000, -5, 0, 'included', 'same_slot_ambiguous', 'timing_ambiguous'),
          ('1', '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 61000, 61000,
           'sender', NULL, '1', '2', NULL, '200', '20', '21000', NULL, NULL, NULL, '200',
           1, 0, false, NULL, NULL, NULL, NULL, 'unknown_outcome', 'unknown', 'outcome_unknown');
        INSERT INTO transaction_observations VALUES
          ('1', '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 60000, 60000, 'a', 10, 61000, -5),
          ('1', '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 60001, 60001, 'b', 10, 61000, -6);
    ",
        )
        .unwrap();
    drop(connection);
    (dir, path)
}

#[test]
fn explorer_filters_and_details_preserve_observations_and_family() {
    let (_dir, path) = snapshot();
    let store = AnalyticsStore::open(path, 1).unwrap();
    let page = store
        .transactions(TransactionFilter {
            min_fee: Some("100"),
            max_fee: Some("150"),
            sort: "fee_cap_wei",
            limit: 10,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(page.total, 1);
    let detail = store
        .transaction_detail(&page.rows[0].tx_hash, Some("1"))
        .unwrap()
        .unwrap();
    assert_eq!(detail.observations.len(), 2);
    assert_eq!(detail.family.len(), 2);
    assert_eq!(detail.transaction.original_delay_ms, Some(-5));
    assert_eq!(detail.transaction.duration_lower_bound_ms, Some(0));
    assert!(
        store
            .transactions(TransactionFilter {
                sort: "bad SQL",
                limit: 10,
                ..Default::default()
            })
            .is_err()
    );
    assert!(
        store
            .transactions(TransactionFilter {
                min_fee: Some("01"),
                limit: 10,
                ..Default::default()
            })
            .is_err()
    );
    assert!(store.transaction_detail("invalid", None).is_err());
}

fn history_range() -> HistoryRange<'static> {
    HistoryRange {
        start_ms: 0,
        end_ms: 180_000,
        chain: None,
        resolution: "minute",
        limit: 1,
        offset: 0,
    }
}

#[test]
fn historical_endpoints_are_bounded_and_paged() {
    let (_dir, path) = snapshot();
    let store = AnalyticsStore::open(path, 1).unwrap();
    for metric in [
        "overview",
        "congestion",
        "arrival-rate",
        "fee-distribution",
        "sources",
        "inclusion-times",
    ] {
        let page = store.network(metric, history_range()).unwrap();
        assert!(page.rows.len() <= 1, "{metric}");
        let mut hourly = history_range();
        hourly.resolution = "hour";
        hourly.chain = Some("1");
        store.network(metric, hourly).unwrap();
    }
    let mut second = history_range();
    second.offset = 1;
    assert!(!store.network("congestion", second).unwrap().rows.is_empty());
    assert!(store.network("unknown", history_range()).is_err());
    let mut daily = history_range();
    daily.resolution = "day";
    daily.end_ms = 86_400_000;
    assert_eq!(store.data_days("coverage", daily).unwrap().rows.len(), 1);
    let mut quality = history_range();
    quality.resolution = "day";
    quality.end_ms = 86_400_000;
    assert_eq!(store.data_days("quality", quality).unwrap().rows.len(), 1);
    assert_eq!(store.manifest().unwrap()["format_version"], 5);
    let hash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let history = store
        .transaction_history(hash, Some("1"), "lifecycle", 1, 0)
        .unwrap()
        .unwrap();
    assert_eq!(history.page.next_offset, Some(1));
    let family = store
        .transaction_history(hash, Some("1"), "replacements", 10, 0)
        .unwrap()
        .unwrap();
    assert_eq!(family.page.rows.len(), 1);
    assert!(
        store
            .transaction_history(hash, None, "lifecycle", 0, 0)
            .is_err()
    );
}

#[test]
fn pressure_filters_and_bounds_are_respected() {
    let (_dir, path) = snapshot();
    let store = AnalyticsStore::open(path, 1).unwrap();
    let result = store.pressure(0, 180000, 0, 9, None, None).unwrap();
    assert_eq!(result.cells.len(), 2);
    assert_eq!(result.cells[0].arrivals, 4);
    assert_eq!(result.cells[0].inclusions, 2);
    assert_eq!(result.cells[0].arrival_gas, 84000.0);
    let filtered = store
        .pressure(0, 180000, 6, 6, Some("2"), Some("observer"))
        .unwrap();
    assert_eq!(filtered.cells.len(), 1);
    assert_eq!(filtered.sources.len(), 1);
    assert!(store.pressure(1, 180000, 0, 9, None, None).is_err());
    assert!(store.pressure(0, 86_460_000, 0, 9, None, None).is_err());
    assert!(store.pressure(0, 180000, 8, 2, None, None).is_err());
}

#[test]
fn replay_queries_filter_dates_types_and_events_with_bounds() {
    let (_dir, path) = snapshot();
    let store = AnalyticsStore::open(path, 1).unwrap();
    let periods = store.replay_periods().unwrap();
    assert_eq!(periods.len(), 1);
    assert_eq!(periods[0].date, "1970-01-01");
    assert!(store.replay_periods_page(0, 0).is_err());
    let (rows, truncated) = store
        .replay_events(0, 180_000, Some("arrival"), Some("2"), 10)
        .unwrap();
    assert!(!truncated);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].event_count, 4);
    let (blocks, _) = store.replay_blocks(100_000, 200_000, 10).unwrap();
    assert_eq!(blocks[0].block_number, 10);
    let (first, more) = store.replay_blocks_page(100_000, 200_000, 1, 0).unwrap();
    assert!(more);
    let (second, _) = store.replay_blocks_page(100_000, 200_000, 1, 1).unwrap();
    assert_ne!(first[0].block_number, second[0].block_number);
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
