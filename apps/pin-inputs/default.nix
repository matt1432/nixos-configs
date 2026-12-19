{buildApp, ...}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-bRz9F/BVwC47oLSbCs0Era/Obm+viebjZNDx8QufvPo=";

  runtimeInputs = [];

  meta.description = ''
    Takes a list of inputs to pin to their current rev in `flake.lock`.
  '';
}
