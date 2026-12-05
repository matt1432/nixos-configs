pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/sonarr";
  imageDigest = "sha256:8f4571cb63ab8f187723a0aa23c9346f5d12b85352e864267e1885ccbafca535";
  hash = "sha256-+GIP9odJUt0963STxTnf8RjDJVPbuFSWogdo3pB2Ka4=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
