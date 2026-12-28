pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "rssbridge/rss-bridge";
  imageDigest = "sha256:a7e7e03816b19b18a852ff1a38a5c211df45663427da97b22e323bc8df6445e3";
  hash = "sha256-Sp7IvXgbfwI64fB36imMGaDKGRr8ZIOmjagG6DQ1PA8=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
