# Source from the native/ directory when using the project-local toolchain.
export CARGO_HOME="$PWD/.dev/cargo" RUSTUP_HOME="$PWD/.dev/rustup"
export PATH="$CARGO_HOME/bin:$PATH"
