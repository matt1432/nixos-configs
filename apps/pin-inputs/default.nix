{buildApp, ...}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-tOnepoulpmVcAdoT1Lr7BH5GBq2Dsnq5cd4d3q0YXl8=";

  runtimeInputs = [];

  meta.description = ''
    Takes a list of inputs to pin to their current rev in `flake.lock`.
  '';
}
