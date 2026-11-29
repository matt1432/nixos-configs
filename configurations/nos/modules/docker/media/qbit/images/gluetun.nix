pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "qmcgaw/gluetun";
  imageDigest = "sha256:e524bca063181a11a56302669cb82b3e62217e379deeb5f52933ae2a8f80bf5b";
  hash = "sha256-N7j569pLeclPEyc3akcqfoBoLir/iFx5kk173Lfqq0A=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
