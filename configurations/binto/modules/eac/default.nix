{
  chaotic,
  config,
  lib,
  pkgs,
  ...
}: let
  inherit (lib) getExe mkForce;

  esp = config.boot.loader.efi.efiSysMountPoint;
  sbctlKeys = "/var/lib/sbctl/keys/db";

  inherit (pkgs.linuxPackages_cachyos-eac-bin) signedBootloader;
  inherit (signedBootloader) certificate;
  signedSdBoot = "${signedBootloader}/systemd-bootx64.efi.signed";

  eacCheck = pkgs.writeShellApplication {
    name = "eac-check";
    runtimeInputs = with pkgs; [coreutils diffutils gnugrep mokutil];
    runtimeEnv = {
      inherit esp;
      signed_sdboot = signedSdBoot;
    };
    text = builtins.readFile ./check.sh;
  };

  installHook = pkgs.writeShellApplication {
    name = "eac-install-bootloader";
    runtimeInputs = with pkgs; [coreutils diffutils gnugrep gnused sbsigntool];
    text = ''
      # bootctl installs nixpkgs' unsigned systemd-boot. Replace it with the
      # CachyOS-signed one, which must never be re-signed.
      for dest in ${esp}/EFI/systemd/systemd-bootx64.efi ${esp}/EFI/BOOT/BOOTX64.EFI; do
        # Like bootctl, leave a fallback loader that is not systemd-boot alone.
        grep -qa 'LoaderInfo: systemd-boot' "$dest" 2>/dev/null || continue
        cmp -s ${signedSdBoot} "$dest" && continue
        cp ${signedSdBoot} "$dest.tmp"
        mv "$dest.tmp" "$dest"
        sync -f "$dest"
      done

      # Make the `eac` specialisation of the new system the default entry.
      # $1 is the eac system itself with `nixos-rebuild --specialisation eac`
      if [ -e "$1/specialisation/eac" ]; then
        eacInit="$(readlink -f "$1/specialisation/eac")/init"
      else
        eacInit="$(readlink -f "$1")/init"
      fi

      eacEntry=$(grep -l "init=$eacInit " ${esp}/loader/entries/nixos-*.conf | head -n1 || true)

      if [ -z "$eacEntry" ]; then
        # Probably a change in nixpkgs' systemd-boot entry format
        echo "eac: no boot entry found for $eacInit, can't make it the default" >&2
        exit 1
      fi

      sed -i -E "s/^(default|preferred) nixos-[0-9a-f]+.*\.conf$/\1 $(basename "$eacEntry")/" ${esp}/loader/loader.conf

      if ! grep -qE "^(default|preferred) $(basename "$eacEntry")$" ${esp}/loader/loader.conf; then
        echo "eac: couldn't set the default entry in ${esp}/loader/loader.conf" >&2
        exit 1
      fi

      # Sign the non-EAC kernels with our own db key, so they boot with Secure Boot on.
      if [ ! -f ${sbctlKeys}/db.key ]; then
        echo "eac: no sbctl keys in ${sbctlKeys}, the non-EAC entries won't boot with Secure Boot on" >&2
        exit 0
      fi

      for kernel in ${esp}/EFI/nixos/*-bzImage.efi; do
        [ -e "$kernel" ] || continue
        sbverify --cert ${certificate} "$kernel" >/dev/null 2>&1 && continue
        sbverify --cert ${sbctlKeys}/db.pem "$kernel" >/dev/null 2>&1 && continue
        sbsign --key ${sbctlKeys}/db.key --cert ${sbctlKeys}/db.pem --output "$kernel.tmp" "$kernel"
        mv "$kernel.tmp" "$kernel"
        sync -f "$kernel"
      done
    '';
  };
in {
  imports = [
    chaotic.nixosModules.nyx-overlay
    chaotic.nixosModules.cachyos-eac
  ];

  chaotic.cachyos-eac.enable = true;

  # Nyx swaps systemd only to ship the signed systemd-boot. Since chaotic follows
  # our nixpkgs, that would mean building systemd locally. The hook copies it instead.
  systemd.package = mkForce pkgs.systemd;

  boot.loader.systemd-boot.extraInstallCommands = ''
    ${getExe installHook} "$1"
  '';

  specialisation.eac.configuration = {
    boot.kernelPackages = mkForce pkgs.linuxPackages_cachyos-eac-bin;

    # The only signed NVIDIA modules for this kernel
    hardware.nvidia.branch = "stable";

    environment.systemPackages = [
      (pkgs.symlinkJoin {
        inherit (pkgs.epic-games-launcher) name meta;
        paths = [pkgs.epic-games-launcher];
        nativeBuildInputs = [pkgs.makeWrapper];
        postBuild = ''
          wrapProgram "$out/bin/epic-games-launcher" --set EGL_DISABLE_SELF_UPDATE 1
        '';
      })
    ];

    # `nh os switch/boot` reads this to stay in the current specialisation
    environment.etc.specialisation.text = "eac";

    systemd.services.eac-check = {
      description = "Check the boot against the EAC Linux v2 requirements";
      wantedBy = ["multi-user.target"];
      serviceConfig = {
        Type = "oneshot";
        RemainAfterExit = true;
        ExecStart = getExe eacCheck;
      };
    };
  };

  environment.systemPackages = [pkgs.sbctl eacCheck];
}
