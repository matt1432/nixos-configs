pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "quay.io/vaultwarden/server";
  imageDigest = "sha256:56a42f2a8c00a9cdc4ba9e4bcbbe752799d2fa602544b380aa487ca1013ff950";
  hash = "sha256-xE6hhmcB4bpXENK/0PnFL6eGUx5bHRqG4hQjqXwn5/4=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
