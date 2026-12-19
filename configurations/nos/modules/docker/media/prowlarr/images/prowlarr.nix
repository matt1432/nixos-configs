pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/prowlarr";
  imageDigest = "sha256:1aa1afd6c10534389d0659d61108d9a5a983dff0e7e03e39c93b53a64c2df0e0";
  hash = "sha256-36Cvf3x/8fixt3kuvhUpjgU8RgdzPudi/IFg9+TkeI4=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
