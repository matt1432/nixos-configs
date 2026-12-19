pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "rssbridge/rss-bridge";
  imageDigest = "sha256:be490ddf7b76b8068b892461252409d61d2e06e0f2351fbed080d0a900a79382";
  hash = "sha256-XaUmqXkWKu7DYJHQym+ZmRQLBcE29E+R0eqFBj97Ds0=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
