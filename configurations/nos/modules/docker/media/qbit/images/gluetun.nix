pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "qmcgaw/gluetun";
  imageDigest = "sha256:ebc2f52f2a7bd31fa48f37fb68be2bd56718280171e1a6b6393f1fb168afef5c";
  hash = "sha256-aquSDHIAqRo+Drgusl63gaP9I21DytYRessVF6Q/MH8=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
