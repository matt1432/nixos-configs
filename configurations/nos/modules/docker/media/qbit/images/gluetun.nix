pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "qmcgaw/gluetun";
  imageDigest = "sha256:1f3af7a5787debc28a72b739caf1e8602f71241b95da3878372aaf050ce39b95";
  hash = "sha256-fivSYB/KNhUQwF2FsTlA5+KeNdNJVpYWiAlmFXDflOk=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
