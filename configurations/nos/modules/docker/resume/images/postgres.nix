pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "postgres";
  imageDigest = "sha256:5bf055c7e002b432aea71501b03b09c53097f68e4456a87529efb48637fae579";
  hash = "sha256-ju9/U7cwi+IkS4eoTerPEMzgVXGZu50QLcm3AKjMm4c=";
  finalImageName = imageName;
  finalImageTag = "18";
}
