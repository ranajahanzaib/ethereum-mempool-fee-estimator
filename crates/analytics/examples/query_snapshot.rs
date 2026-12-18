use analytics::{AnalyticsStore, HistoryRange, Resolution, TransactionFilter};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.get(1).is_some_and(|arg| arg == "network") {
        let store = AnalyticsStore::open(&args[0], 1)?;
        let page = store.network(
            &args[2],
            HistoryRange {
                start_ms: 0,
                end_ms: 180_000,
                chain: None,
                resolution: "minute",
                limit: 100,
                offset: 0,
            },
        )?;
        println!("{}", serde_json::to_string(&page)?);
        return Ok(());
    }
    if args.get(1).is_some_and(|arg| arg == "manifest") {
        let store = AnalyticsStore::open(&args[0], 1)?;
        println!("{}", store.manifest()?);
        return Ok(());
    }
    if args.get(1).is_some_and(|arg| arg == "transactions") {
        let store = AnalyticsStore::open(&args[0], 1)?;
        let page = store.transactions(TransactionFilter {
            sort: "fee_cap_wei",
            descending: true,
            limit: 10,
            ..Default::default()
        })?;
        println!("{}", serde_json::to_string(&page)?);
        return Ok(());
    }
    if args.get(1).is_some_and(|arg| arg == "detail") {
        let store = AnalyticsStore::open(&args[0], 1)?;
        let detail = store.transaction_detail(&args[2], None)?;
        println!("{}", serde_json::to_string(&detail)?);
        return Ok(());
    }
    if args.get(1).is_some_and(|arg| arg == "pressure") {
        if args.len() != 8 {
            return Err("usage: query_snapshot DATABASE pressure START END MIN_BAND MAX_BAND TYPE_OR_DASH SOURCE_OR_DASH".into());
        }
        let store = AnalyticsStore::open(&args[0], 1)?;
        let result = store.pressure(
            args[2].parse()?,
            args[3].parse()?,
            args[4].parse()?,
            args[5].parse()?,
            (args[6] != "-").then_some(args[6].as_str()),
            (args[7] != "-").then_some(args[7].as_str()),
        )?;
        println!("{}", serde_json::to_string(&result)?);
        return Ok(());
    }
    if args.len() != 6 {
        return Err(
            "usage: query_snapshot DATABASE RESOLUTION START END CHAIN_OR_DASH LIMIT".into(),
        );
    }
    let resolution = match args[1].as_str() {
        "second" => Resolution::Second,
        "minute" => Resolution::Minute,
        "hour" => Resolution::Hour,
        "day" => Resolution::Day,
        "block" => Resolution::Block,
        _ => return Err("unknown resolution".into()),
    };
    let chain = (args[4] != "-").then_some(args[4].as_str());
    let store = AnalyticsStore::open(&args[0], 1)?;
    let result = store.query(
        resolution,
        args[2].parse()?,
        args[3].parse()?,
        chain,
        args[5].parse()?,
    )?;
    println!("{}", serde_json::to_string(&result)?);
    Ok(())
}
