pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "freshrss/freshrss";
  imageDigest = "sha256:53369190b19f3df7a1eff4fbc950b32fb4adf38562869161ce4d6311c9d00c43";
  hash = "sha256-GpF1Rh7GCgxr75dvODDFrHwipcoYGHt2AsLDQAL7xHk=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
