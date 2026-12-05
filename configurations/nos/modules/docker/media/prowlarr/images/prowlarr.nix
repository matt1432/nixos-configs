pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/prowlarr";
  imageDigest = "sha256:5411875d60114c4cedeb0a681b531da790b22e1901d7b15563a742dccea6e628";
  hash = "sha256-jz0sI1nLQeDAROGAHpgWkype+kFYtQsfa7Ri/dfDRJo=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
