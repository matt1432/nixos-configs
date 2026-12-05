pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "rssbridge/rss-bridge";
  imageDigest = "sha256:67cb38b1c46f90c85cfa5b4065662fa95a95a6398a00942b64b913135b0ebbdb";
  hash = "sha256-94KQa4D19hDr85yUrfUegaD53Kq8F4C+/YjG6pNvLoQ=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
