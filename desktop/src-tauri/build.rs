fn main() {
    // CI sets ZLINK_BUILD (the Studio workflow's run number); the updater compares it with studio-version.json
    println!("cargo:rerun-if-env-changed=ZLINK_BUILD");
    tauri_build::build()
}
