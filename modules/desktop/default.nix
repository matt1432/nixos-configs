self: {
  config,
  lib,
  ...
}: let
  inherit (self.inputs) home-manager;

  inherit (lib) elemAt mkIf mkOption types;

  cfg = config.roles.desktop;
  flakeDir = config.environment.variables.FLAKE;

  hyprCfg =
    config
    .home-manager
    .users
    .${cfg.user}
    .wayland
    .windowManager
    .hyprland;
in {
  imports = [
    (import ./manager self)
    (import ./environment self)

    self.nixosModules.nvidia
    home-manager.nixosModules.home-manager
  ];

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = lib.hasPrefix "/home/${cfg.user}/" flakeDir;
        message = ''
          Your $FLAKE environment variable needs to point to a directory in
          the main users' home to use the desktop module.
        '';
      }
    ];

    nixpkgs.overlays = [
      self.inputs."hyprland".overlays.hyprland-packages
      self.inputs."hyprland".overlays.hyprland-extras # for xdph

      (final: prev: {
        hyprlandPlugins =
          (final.callPackage "${final.path}/pkgs/applications/window-managers/hyprwm/hyprland-plugins/default.nix" {
            hyprland = hyprCfg.finalPackage;
          })
          // {
            # NOTE: remove once hyprexpo's hyprland-git branch supports the locked Hyprland
            hyprexpo = (final.callPackage "${self.inputs.hyprexpo-src}/default.nix" {}).overrideAttrs (o: {
              patches = (o.patches or []) ++ [./hyprexpo-hyprland-git.patch];
            });
          };
      })

      self.inputs."hyprgrass".overlays.default
      self.inputs."touchpos".overlays.default
      self.inputs."hyprpaper".overlays.hyprpaper-with-deps
    ];
  };

  options.roles.desktop = {
    enable = mkOption {
      type = types.bool;
      default = false;
    };

    user = mkOption {
      type = types.str;
      description = ''
        The name of the user who is going to be using the "DE".
      '';
    };

    easyeffects.enable = mkOption {
      type = types.bool;
      default = false;
      description = ''
        Whether we want to easyeffects.
      '';
    };

    ags.enable = mkOption {
      type = types.bool;
      default = false;
      description = ''
        Whether we want to enable AGS for the DE shell.
      '';
    };

    mainMonitor = mkOption {
      type = types.str;
      description = ''
        The name of the main monitor used for Hyprland
        and Greetd which also uses Hyprland.
      '';
      # This is to allow a bash script to know whether this value exists
      default = "null";
    };

    fontName = mkOption {
      type = types.str;
      default = elemAt config.fonts.fontconfig.defaultFonts.monospace 0;
    };

    fontSize = mkOption {
      type = types.float;
      default = 12.0;
      description = ''
        The size of the font in GUIs.
      '';
    };

    isLaptop = mkOption {
      type = types.bool;
      description = ''
        If the computer is a laptop.
      '';
      default = false;
    };

    isTouchscreen = mkOption {
      type = types.bool;
      description = ''
        If the computer has a touchscreen.
      '';
      default = false;
    };

    displayManager = {
      enable = mkOption {
        type = types.bool;
        default = true;
        description = ''
          Whether we want to enable the Display Manager.
        '';
      };

      duplicateScreen = mkOption {
        type = types.bool;
        description = ''
          If we should duplicate the login prompt on all monitors.
        '';
        default = true;
      };
    };
  };

  # For accurate stack trace
  _file = ./default.nix;
}
