// W's recovery phrase is its 24 words. Phase 4 puts money under W in a Fedimint
// wallet, so the wallet must restore from those words. This runs keys' vectors
// through Fedimint's own crates at v0.13.0 and through fedimint-sdk 0.1.0, the
// code @fedimint/web-sdk 0.1.0 runs in the browser.
//
//   cargo test --release   (in keys/test/fedimint-restore)

use std::str::FromStr;

use fedimint_bip39::{Bip39RootSecretStrategy, Language, Mnemonic};
use fedimint_client::Client;
use fedimint_client_module::secret::{get_default_client_secret, RootSecretStrategy};
use fedimint_core::config::FederationId;
use fedimint_core::db::mem_impl::MemDatabase;
use fedimint_core::db::Database;
use fedimint_core::encoding::Encodable;
use fedimint_core::module::registry::ModuleRegistry;
use fedimint_derive_secret::DerivableSecret;

struct Account {
    id: String,
    w: String,
    phrase: String,
    federation: String,
    root_prk: String,
    client_prk: String,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn vectors() -> serde_json::Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../test-vectors/keys-v1.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Every vector that pins a Fedimint secret for W: kd01 and kd02.
fn accounts() -> Vec<Account> {
    let doc = vectors();
    let s = |v: &serde_json::Value| v.as_str().unwrap().to_owned();
    let out: Vec<Account> = doc["vectors"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["expected"]["wallet"]["fedimint_root_prk"].is_string())
        .map(|v| Account {
            id: s(&v["id"]),
            w: s(&v["input"]["wallet_secret"]),
            phrase: s(&v["expected"]["wallet"]["mnemonic"]),
            federation: s(&v["input"]["federation_id"]),
            root_prk: s(&v["expected"]["wallet"]["fedimint_root_prk"]),
            client_prk: s(&v["expected"]["wallet"]["fedimint_client_prk"]),
        })
        .collect();
    assert_eq!(
        out.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(),
        ["kd01", "kd02"]
    );
    out
}

/// The 64-byte HKDF PRK a DerivableSecret holds: the tail of its consensus
/// encoding, which is its level and then that PRK.
fn prk(secret: &DerivableSecret) -> String {
    let bytes = secret.consensus_encode_to_vec();
    hex(&bytes[bytes.len() - 64..])
}

fn parse(phrase: &str) -> Mnemonic {
    Mnemonic::parse_in_normalized(Language::English, phrase).unwrap()
}

#[test]
fn the_24_words_open_the_secrets_keys_derives_for_w() {
    for a in accounts() {
        let words = parse(&a.phrase);
        assert_eq!(words.word_count(), 24, "{}", a.id);
        // The words are W itself: their entropy is the 32-byte secret.
        assert_eq!(hex(&words.to_entropy()), a.w, "{}", a.id);

        // The strategy as fedimint-bip39 ships it, WORD_COUNT left at its default of 12.
        let root = <Bip39RootSecretStrategy as RootSecretStrategy>::to_root_secret(&words);
        assert_eq!(prk(&root), a.root_prk, "{} root", a.id);
        // WORD_COUNT has no part in reading a phrase.
        assert_eq!(
            prk(&Bip39RootSecretStrategy::<24>::to_root_secret(&words)),
            a.root_prk
        );

        let federation = FederationId::from_str(&a.federation).unwrap();
        let client = get_default_client_secret(&root, &federation);
        assert_eq!(prk(&client), a.client_prk, "{} client", a.id);
    }
}

#[test]
fn word_count_is_read_only_when_a_phrase_is_generated() {
    let mut rng = fedimint_core::secp256k1::rand::rngs::OsRng;
    assert_eq!(
        <Bip39RootSecretStrategy as RootSecretStrategy>::random(&mut rng).word_count(),
        12
    );
    assert_eq!(
        Bip39RootSecretStrategy::<24>::random(&mut rng).word_count(),
        24
    );
}

#[tokio::test]
async fn a_stored_phrase_comes_back_with_all_24_words() {
    for a in accounts() {
        let words = parse(&a.phrase);

        // The strategy's own encoding: the entropy, decoded with no word-count check.
        let mut encoded = Vec::new();
        <Bip39RootSecretStrategy as RootSecretStrategy>::consensus_encode(&words, &mut encoded)
            .unwrap();
        let decoded = <Bip39RootSecretStrategy as RootSecretStrategy>::consensus_decode_partial(
            &mut &encoded[..],
        )
        .unwrap();
        assert_eq!(decoded.word_count(), 24);
        assert_eq!(decoded.to_string(), a.phrase);

        // The client's secret slot, written and read back as an application keeps the phrase there.
        let db = Database::new(MemDatabase::new(), ModuleRegistry::default());
        Client::store_encodable_client_secret(&db, words.to_entropy())
            .await
            .unwrap();
        let entropy = Client::load_decodable_client_secret::<Vec<u8>>(&db)
            .await
            .unwrap();
        let reopened = Mnemonic::from_entropy(&entropy).unwrap();
        assert_eq!(reopened.to_string(), a.phrase);
        assert_eq!(
            prk(&<Bip39RootSecretStrategy as RootSecretStrategy>::to_root_secret(&reopened)),
            a.root_prk
        );
    }
}

#[test]
fn a_mistyped_phrase_opens_nothing() {
    // kl07's second case: W's words reversed, so the checksum fails.
    let doc = vectors();
    let kl07 = doc["vectors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == "kl07")
        .unwrap();
    let reversed = kl07["cases"][1]["input"]["phrase"].as_str().unwrap();
    assert_eq!(reversed.split(' ').count(), 24);
    assert!(Mnemonic::parse_in_normalized(Language::English, reversed).is_err());
    assert!(
        fedimint_sdk::Mnemonic::from_words(reversed.split(' ').map(str::to_owned).collect())
            .is_err()
    );
}

#[test]
fn the_sdk_takes_the_24_words() {
    for a in accounts() {
        let words: Vec<String> = a.phrase.split(' ').map(str::to_owned).collect();
        let m = fedimint_sdk::Mnemonic::from_words(words.clone()).unwrap();
        assert_eq!(m.words(), words);
        // A paper backup typed in capitals, with a line break, is the same seed.
        let typed = a.phrase.to_uppercase().replacen(' ', "\n", 1);
        assert_eq!(
            typed.parse::<fedimint_sdk::Mnemonic>().unwrap().words(),
            words
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_sdk_keeps_the_24_words_and_reopens_on_them() {
    let [a, b] = <[Account; 2]>::try_from(accounts()).ok().unwrap();
    let words = |p: &str| p.split(' ').map(str::to_owned).collect::<Vec<_>>();
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("sdk-restore");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let at = || fedimint_sdk::Storage::at(dir.to_str().unwrap()).unwrap();

    // Restore: W's words establish the seed of an empty store.
    let sdk = fedimint_sdk::Sdk::builder()
        .storage(at())
        .mnemonic(fedimint_sdk::Mnemonic::from_words(words(&a.phrase)).unwrap())
        .build()
        .await
        .unwrap();
    assert_eq!(sdk.export_mnemonic().words(), words(&a.phrase));
    sdk.shutdown().await.unwrap();
    drop(sdk);

    // Reopened with no words, the store gives back all 24.
    let sdk = fedimint_sdk::Sdk::builder()
        .storage(at())
        .build()
        .await
        .unwrap();
    assert_eq!(sdk.export_mnemonic().words(), words(&a.phrase));
    sdk.shutdown().await.unwrap();
    drop(sdk);

    // Other words over the same store are refused, not swapped in.
    let other = fedimint_sdk::Sdk::builder()
        .storage(at())
        .mnemonic(fedimint_sdk::Mnemonic::from_words(words(&b.phrase)).unwrap())
        .build()
        .await;
    assert_eq!(
        other.err().unwrap().code,
        fedimint_sdk::ErrorCode::SeedMismatch
    );
    let _ = std::fs::remove_dir_all(&dir);
}
