pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "postgres";
  imageDigest = "sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc";
  hash = "sha256-ju9/U7cwi+IkS4eoTerPEMzgVXGZu50QLcm3AKjMm4c=";
  finalImageName = imageName;
  finalImageTag = "18";
}
