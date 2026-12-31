final: prev: {
  onnxruntime =
    if prev.config.cudaSupport
    then
      prev.onnxruntime.overrideAttrs (old: {
        # Every CUDA host has an sm_86 GPU, and building kernels for all the
        # default architectures takes hours. This also skips sm_107, which
        # fails to build: https://github.com/microsoft/onnxruntime/pull/34919
        cmakeFlags =
          map (
            flag:
              if final.lib.hasPrefix "-DCMAKE_CUDA_ARCHITECTURES" flag
              then final.lib.cmakeFeature "CMAKE_CUDA_ARCHITECTURES" "86"
              else flag
          )
          old.cmakeFlags;

        # contrib_ops/cuda/moe/qmoe_offload.cc includes nvtx3/nvToolsExt.h
        buildInputs = old.buildInputs ++ [final.cudaPackages.nvtx];

        # postFixup calls remove-references-to, which nothing else provides
        nativeBuildInputs = old.nativeBuildInputs ++ [final.removeReferencesTo];
      })
    else prev.onnxruntime;

  # NOTE: https://nixpkgs-tracker.ocfox.me/?pr=607566
  cmake-format = prev.cmake-format.overridePythonAttrs {
    pname = "cmakelang";
  };

  # NOTE: https://nixpkgs-tracker.ocfox.me/?pr=609071
  rubber = prev.rubber.overridePythonAttrs {
    dontCheckPythonMetadata = true;
  };

  pythonPackagesExtensions =
    prev.pythonPackagesExtensions
    ++ [
      (pyFinal: pyPrev: {
        # wheel 0.48's `pack`, used by pythonRelaxDepsHook, imports packaging
        # but wheel doesn't propagate it
        material-color-utilities = pyPrev.material-color-utilities.overridePythonAttrs (old: {
          nativeBuildInputs = (old.nativeBuildInputs or []) ++ [pyFinal.packaging];
        });
      })
    ];
}
