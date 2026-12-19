pkgs:
pkgs.dockerTools.pullImage rec {
  imageName = "ghcr.io/immich-app/postgres";
  imageDigest = "sha256:a1c18549fff597b92a7b7dbe25aac3f0a284195b2ca49d89a5fb15a1a226e0c3";
  hash = "sha256-B6Go5MEWZ2RT/zvsmNJ1e+q1HCXUpoKz11VeZauMt7c=";
  finalImageName = imageName;
  finalImageTag = "19-vectorchord1.5.0";
}
