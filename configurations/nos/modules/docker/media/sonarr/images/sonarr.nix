pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/linuxserver/sonarr";
  imageDigest = "sha256:5c943771636f8f13b833efc0eae81b9373737435a262503a29157842c052ed0b";
  hash = "sha256-+hjzbiJXIrBEU6cBsb7oLSuOE1sOMGX6kn4aJAWKslo=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
