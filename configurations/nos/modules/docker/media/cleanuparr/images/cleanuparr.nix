pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/cleanuparr/cleanuparr";
  imageDigest = "sha256:cdfeff21366be8a1018b90af9e98467f555ace2b738a5a50961546bdf673c1f5";
  hash = "sha256-hoHuvKy+EvGMpLhNfhcne1c14wzUOhLD2Z0K4S2i+Jo=";
  finalImageName = imageName;
  finalImageTag = "latest";
}
