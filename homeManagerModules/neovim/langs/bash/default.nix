{
  config,
  lib,
  pkgs,
  ...
}: let
  inherit (lib) attrValues getExe mkBefore mkIf;

  cfg = config.programs.neovim;
in {
  config = mkIf (cfg.enable && cfg.ideConfig.enableBash) {
    programs = {
      # I love doing typos
      bash.shellAliases = {
        nivm = "nvim";
        nivim = "nvim";
      };

      neovim = {
        defaultEditor = true;
        viAlias = true;
        vimAlias = true;

        # We keep the packages here because shell scripts are too common
        extraPackages = attrValues {
          inherit
            (pkgs)
            bash-language-server
            shellcheck
            ;
        };

        initLua =
          mkBefore
          # lua
          ''
            vim.api.nvim_create_autocmd({ "FileType", "BufEnter" }, {
                pattern = "sh",
                callback = function(args)
                    vim.bo[args.buf].ts = 4;
                    vim.bo[args.buf].sw = 4;
                    vim.bo[args.buf].sts = 0;
                    vim.bo[args.buf].expandtab = true;
                end,
            })

            vim.lsp.enable("bashls")
            vim.lsp.config("bashls", {
                capabilities = require("cmp_nvim_lsp").default_capabilities(),

                settings = {
                    bashIde = {
                        shellcheckPath = "${getExe pkgs.shellcheck}",
                    },
                },
            })
          '';
      };
    };
  };

  # For accurate stack trace
  _file = ./default.nix;
}
