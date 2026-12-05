pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/gameyfin/gameyfin";
  imageDigest = "sha256:c5645e82904cf86b291eb31ecc72441b88e2774fc2a49d9619d0601971180503";
  hash = "sha256-dMCF93mp1vB9umTK/M051db24rSEdH3KnyH9Ub3IJ28=";
  finalImageName = imageName;
  finalImageTag = "2";
}
