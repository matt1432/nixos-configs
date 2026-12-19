pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "getmeili/meilisearch";
  imageDigest = "sha256:b157ba34b1b66bd0a9bfe88a67b50bcd75048a33eea23d5b3a421b42de9fcc64";
  hash = "sha256-wgx2i3Lqy3D2aN0NBQIsuBhrCzkvInknNFTi3vbW5mo=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
