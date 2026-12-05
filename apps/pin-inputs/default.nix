{buildApp, ...}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-rb5gIoETG+RTLmVD2NRZnyr1ydB8tO8yeBvFppHxX7I=";

  runtimeInputs = [];

  meta.description = ''
    Takes a list of inputs to pin to their current rev in `flake.lock`.
  '';
}
