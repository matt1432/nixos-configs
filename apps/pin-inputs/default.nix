{buildApp, ...}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-FjHOwF4uJZ96aEoDP9tmcbw3saB3LI2XItWh8lybB8M=";

  runtimeInputs = [];

  meta.description = ''
    Takes a list of inputs to pin to their current rev in `flake.lock`.
  '';
}
