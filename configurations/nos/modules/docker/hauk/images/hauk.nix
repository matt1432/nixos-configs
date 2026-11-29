pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "bilde2910/hauk";
  imageDigest = "sha256:26831a65582ba434e1a19b304c34348ceac21d5a9be7cf3fe9cb3099c3819ded";
  sha256 = "0dx7g8hrm4gz5bwd2v12l0hvyvbwrf9yiyqsn1pvw62ii8j721zp";
  finalImageName = imageName;
  finalImageTag = "latest";
}
