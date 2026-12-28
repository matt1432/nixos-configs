{buildApp, ...}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-iTNfGorfINSkVDoqCb/n6LDszH5fsAKURPa1URkcxdM=";

  runtimeInputs = [];

  meta.description = ''
    Takes a list of inputs to pin to their current rev in `flake.lock`.
  '';
}
