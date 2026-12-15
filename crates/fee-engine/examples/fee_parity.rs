use fee_engine::{
    CANCUN_BLOB_PARAMETERS, PRAGUE_BLOB_PARAMETERS, U256, blob_base_fee,
    dynamic_effective_priority_fee, legacy_effective_priority_fee, next_base_fee, wei_to_gwei,
};
use serde_json::{Value, json};
use std::io::{self, BufRead};

fn evaluate(input: &Value) -> Value {
    let number = |key: &str| -> U256 {
        input[key]
            .as_str()
            .expect("missing number")
            .parse()
            .expect("invalid number")
    };
    let result = match input["op"].as_str().expect("missing operation") {
        "dynamic" => dynamic_effective_priority_fee(number("base"), number("cap"), number("tip")),
        "legacy" => Ok(legacy_effective_priority_fee(
            number("base"),
            number("price"),
        )),
        "next" => next_base_fee(number("base"), number("used"), number("limit")).map(Some),
        "blob" => {
            let parameters = match input["fork"].as_str() {
                Some("cancun") => CANCUN_BLOB_PARAMETERS,
                Some("prague") => PRAGUE_BLOB_PARAMETERS,
                _ => panic!("invalid fork"),
            };
            let excess = input["excess"].as_str().unwrap().parse().unwrap();
            blob_base_fee(excess, parameters).map(Some)
        }
        "format" => return json!({"value": wei_to_gwei(number("wei"))}),
        _ => panic!("unknown operation"),
    };
    match result {
        Ok(value) => json!({"value": value.map(|n| n.to_string())}),
        Err(error) => json!({"error": format!("{error:?}")}),
    }
}

fn main() {
    for line in io::stdin().lock().lines() {
        let line = line.expect("read input");
        let input: Value = serde_json::from_str(&line).expect("parse input");
        println!("{}", evaluate(&input));
    }
}
