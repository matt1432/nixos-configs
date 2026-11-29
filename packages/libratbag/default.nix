{
  # nix build inputs
  lib,
  libratbag-src,
  # deps
  libratbag,
  ...
}: let
  inherit (lib) elemAt head match readFile splitString;

  releaseVer = head (
    match
    "^([^']*).*"
    (
      elemAt
      (splitString "version : '" (readFile "${libratbag-src}/meson.build"))
      1
    )
  );
in
  libratbag.overrideAttrs {
    pname = "libratbag";
    version = "${releaseVer}+${libratbag-src.shortRev}";
    src = libratbag-src;
    patches = [];
  }
