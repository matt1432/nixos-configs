{
  # params
  pname,
  description,
  # nix build inputs
  lib,
  stdenv,
  addDriverRunpath,
  makeWrapper,
  gpu-screen-recorder-src,
  # deps
  dbus,
  ffmpeg,
  libdrm,
  libglvnd,
  libpulseaudio,
  libva,
  libxcomposite,
  libxdamage,
  libxi,
  libxrandr,
  meson,
  ninja,
  pipewire,
  pkg-config,
  vulkan-loader,
  vulkan-headers,
  wayland,
  wayland-scanner,
  ...
}: let
  inherit (lib) head makeLibraryPath match optionalString splitString;
  inherit (builtins) readFile;

  tag = head (
    match
    "^([^']*).*"
    (
      head (
        splitString "version: '" (readFile "${gpu-screen-recorder-src}/meson.build")
      )
    )
  );
in
  stdenv.mkDerivation {
    inherit pname;
    version = "${tag}+${gpu-screen-recorder-src.shortRev}";

    src = gpu-screen-recorder-src;

    # Get rid of useless warning due to how I install the package
    postPatch = ''
      sed -i 's/.*gsr-kms-server is not installed in the same directory.*//' ./kms/client/kms_client.c
    '';

    nativeBuildInputs = [
      makeWrapper
      meson
      ninja
      pkg-config
    ];

    buildInputs = [
      dbus
      ffmpeg
      libdrm
      libpulseaudio
      libva
      pipewire
      vulkan-loader
      vulkan-headers
      wayland
      wayland-scanner
      libxcomposite
      libxdamage
      libxi
      libxrandr
    ];

    mesonFlags = [
      "-Dcapabilities=false"
      "-Dnvidia_suspend_fix=false"
      "-Dsystemd=false"
    ];

    fixupPhase =
      optionalString (pname == "gpu-screen-recorder")
      # bash
      ''
        runHook preFixup

        wrapProgram $out/bin/gpu-screen-recorder \
          --prefix LD_LIBRARY_PATH : "${
          makeLibraryPath [
            addDriverRunpath.driverLink
            libglvnd
          ]
        }"

        runHook postFixup
      '';

    # This is needed to force gsr to lookup kms in PATH
    # to get the security wrapper
    postFixup =
      optionalString (pname == "gsr-kms-server")
      # bash
      ''
        rm -f $out/bin/{gpu-screen-recorder,gsr-dbus-server}
      ''
      + optionalString (pname == "gpu-screen-recorder")
      # bash
      ''
        rm -f $out/bin/{gsr-kms-server,gsr-dbus-server}
      ''
      + optionalString (pname == "gsr-dbus-server")
      # bash
      ''
        rm -f $out/bin/{gpu-screen-recorder,gsr-kms-server}
      '';

    meta = {
      mainProgram = pname;
      license = lib.licenses.gpl3Only;
      platforms = ["x86_64-linux"];
      homepage = "https://git.dec05eba.com/gpu-screen-recorder/about";
      inherit description;
    };
  }
