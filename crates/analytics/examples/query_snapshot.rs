use analytics::{AnalyticsStore, Resolution};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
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
