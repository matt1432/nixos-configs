{
  buildApp,
  curl,
  findutils,
  go,
  jq,
  just,
  nix-update,
  nodejs_26,
  prefetch-npm-deps,
  ...
}:
buildApp {
  src = ./.;
  npmDepsHash = "sha256-d7n7ZBmFd+CLNEJdVf6RqtaxLPtu5E7BEn/3q8XFZA8=";

  runtimeInputs = [
    curl
    findutils
    go
    jq
    just
    nix-update
    # npm 12 refuses remote tarball deps (EALLOWREMOTE), which breaks
    # updating the ags package-lock.json
    nodejs_26
    prefetch-npm-deps

    # We want to use the one from my config with authfile
    # (callPackage ../../modules/docker/updateImage.nix {})
  ];

  meta.description = ''
    Updates all derivation sources in this repository and
    generates a commit message for the changes made.
  '';
}
