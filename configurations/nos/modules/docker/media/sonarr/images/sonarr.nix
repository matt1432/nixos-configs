pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/sonarr";
  imageDigest = "sha256:d6bac2bcea29983e4588289bfcea8264639a7f2fce5d2a71af2c4283c15e9293";
  hash = "sha256-wi4LessM/25pyA6ZtA81YJoSwWq4QufozKSaKjgeA2k=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
