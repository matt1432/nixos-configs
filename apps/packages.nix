{inputs, ...}: (final: prev: {
  appsPackages = let
    inherit (final.lib) listToAttrs nameValuePair;

    buildApp = attrs: (final.callPackage ./buildApp.nix ({} // inputs // attrs));
    callPackage = file: final.callPackage file ({inherit buildApp;} // inputs);
  in
    listToAttrs (map (x: nameValuePair x (callPackage ./${x})) [
      "eval-warnings"
      "extract-subs"
      "gen-docs"
      "list2series"
      "mc-mods"
      "pin-inputs"
      "sync-subs"
      "update-sources"
    ]);
})
