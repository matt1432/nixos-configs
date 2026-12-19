{
  config,
  lib,
  ...
}: let
  inherit (lib) mkBefore mkIf;

  cfg = config.programs.neovim;
in {
  config = mkIf cfg.enable {
    programs = {
      neovim = {
        initLua =
          mkBefore
          # lua
          ''
            LoadDevShell({
                name = "ocaml",
                pattern = {
                    "ocaml",
                    "menhir",
                    "ocamlinterface",
                    "ocamllex",
                    "reason",
                    "dune",
                },
                pre_shell_callback = function(bufnr)
                    vim.bo[bufnr].ts = 4;
                    vim.bo[bufnr].sw = 4;
                    vim.bo[bufnr].sts = 0;
                    vim.bo[bufnr].expandtab = true;
                end,
                language_servers = {
                    ocamllsp = function(start)
                        start()
                    end,
                },
            })
          '';
      };
    };
  };

  # For accurate stack trace
  _file = ./default.nix;
}
