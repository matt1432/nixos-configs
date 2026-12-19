{
  config,
  lib,
  pkgs,
  ...
}: let
  inherit (lib) getExe mkIf;

  cfg = config.programs.neovim;
in {
  config = mkIf cfg.enable {
    home.activation = {
      installParsers = lib.hm.dag.entryAfter ["writeBoundary"] ''
        run ${getExe (pkgs.writeShellApplication {
          name = "installParsersWrapper";
          runtimeInputs = [cfg.finalPackage];
          text = ''
            ${pkgs.vimPlugins.nvim-treesitter.src}/scripts/install-parsers.lua |&
                grep -v 'Compiling' |
                grep -v 'Generating' |
                grep -v "ENOENT: no such file or directory (cmd): 'curl'" |
                grep -v 'Downloading' ||
                # Doesn't exit with 0 because it only installs missing ones
                true
          '';
        })}
      '';
    };

    programs.neovim.plugins = [
      {
        plugin = pkgs.vimPlugins.nvim-treesitter-context;
        type = "lua";
        config = ''
          require("treesitter-context").setup({
              enable = true,
              max_lines = 3,
              min_window_height = 20,
          })

          vim.cmd.hi("TreesitterContextBottom", "gui=underline guisp=Grey")
        '';
      }

      pkgs.vimPlugins.nvim-treesitter-textobjects

      {
        plugin = pkgs.vimPlugins.nvim-treesitter.withAllGrammars;
        type = "lua";
        config = ''
          -- Returns whether a parser was found and started for the buffer
          _G.start_treesitter = function(bufnr)
              local lang = vim.treesitter.language.get_lang(vim.bo[bufnr].filetype)

              if lang == nil or not vim.treesitter.language.add(lang) then
                  return false
              end

              if not pcall(vim.treesitter.start, bufnr, lang) then
                  return false
              end

              vim.bo[bufnr].indentexpr = "v:lua.require'nvim-treesitter'.indentexpr()"
              return true
          end

          vim.api.nvim_create_autocmd("FileType", {
              callback = function(args)
                  start_treesitter(args.buf)
              end,
          })
        '';
      }
    ];
  };

  # For accurate stack trace
  _file = ./treesitter.nix;
}
