use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=src/cef_host.cpp");

    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let cef_usr = manifest.join(".dev/cef-sysroot/usr");
    if !cef_usr.join("lib/cef/libcef.so").is_file() {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let obj = out_dir.join("cef_host.o");
    let lib = out_dir.join("libcef_host.a");

    let pkg_cflags = Command::new("pkg-config")
        .args(["--cflags", "sdl3", "gl", "egl"])
        .output()
        .expect("pkg-config sdl3 gl egl failed");
    assert!(pkg_cflags.status.success(), "pkg-config --cflags failed");
    let cflags_str = String::from_utf8(pkg_cflags.stdout).unwrap();

    let mut gpp = Command::new("g++");
    gpp.arg("-std=c++20")
        .arg("-O2")
        .arg("-fPIC")
        .arg("-Wall")
        .arg("-Wextra")
        .arg("-Wno-unused-parameter")
        .arg(format!("-I{}", cef_usr.join("include/cef").display()));
    for flag in cflags_str.split_whitespace() {
        gpp.arg(flag);
    }
    gpp.arg("-c")
        .arg(manifest.join("src/cef_host.cpp"))
        .arg("-o")
        .arg(&obj);
    let st = gpp.status().expect("failed to invoke g++");
    assert!(st.success(), "g++ failed compiling cef_host.cpp");

    let ar = Command::new("ar")
        .args(["rcs"])
        .arg(&lib)
        .arg(&obj)
        .status()
        .expect("failed to invoke ar");
    assert!(ar.success(), "ar failed");

    let cef_lib = cef_usr.join("lib/cef");
    let usr_lib = cef_usr.join("lib");

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-search=native={}", cef_lib.display());
    println!("cargo:rustc-link-search=native={}", usr_lib.display());
    println!(
        "cargo:rustc-link-arg-bin=stremio-enhanced-cef=-Wl,-rpath,{}:{}",
        cef_lib.display(),
        usr_lib.display()
    );
}
