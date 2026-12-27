import type { HLJSApi, Language } from "highlight.js";

export interface ScientificLanguageEntry {
  id: string;
  name: string;
  aliases: string[];
  definition: (hljs: HLJSApi) => Language;
}

const SCI_NUMBER = {
  scope: "number",
  match: /(?:\b\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+-]?\d+)?/,
};

const SWB_VAR = {
  scope: "variable",
  match: /@[\w:.-]+@/,
};

export const SCIENTIFIC_BUILTIN_LANGUAGES: readonly ScientificLanguageEntry[] = [
  {
    id: "sdevice",
    name: "Sentaurus Device (TCAD)",
    aliases: ["tcad", "sentaurus", "des", "sdevice-cmd"],
    definition: (hljs) => ({
      name: "Sentaurus Device (TCAD)",
      aliases: ["tcad", "sentaurus", "des", "sdevice-cmd"],
      case_insensitive: false,
      keywords: {
        keyword: [
          "File", "Electrode", "Thermode", "Physics", "Plot", "CurrentPlot",
          "Math", "Solve", "System", "Device", "Material", "MaterialInterface",
          "Region", "RegionInterface", "Global", "Insert", "Coupled",
          "Quasistationary", "Transient", "NewCurrentPrefix", "NewCurrentFile",
          "InitialStep", "MaxStep", "MinStep", "Increment", "Decrement",
          "Goal", "Load", "Save", "Plugin", "MonteCarlo", "Optics", "Thermal",
        ],
        built_in: [
          "DriftDiffusion", "Hydrodynamic", "Thermodynamic", "Poisson",
          "Electron", "Hole", "EffectiveIntrinsicDensity", "OldSlotboom",
          "BandGapNarrowing", "Mobility", "DopingDep", "HighFieldSaturation",
          "Enormal", "PhuMob", "Recombination", "SRH", "Auger", "Avalanche",
          "Band2Band", "Fermi", "eQuantumPotential", "hQuantumPotential",
          "Traps", "eBarrierTunneling", "hBarrierTunneling", "Piezo", "Aniso",
          "IncompleteIonization", "RecGenHeat", "JouleHeat", "Extrapolate",
          "Derivatives", "Iterations", "Notdamped", "RelErrControl", "Method",
          "Pardiso", "ILS", "Super", "Number_of_Threads", "Grid", "Doping",
          "Current", "Output", "Parameter", "Name", "Voltage", "Barrier",
          "Workfunction", "Schottky", "Resist", "Temperature", "AreaFactor",
          "Time", "Range", "Initial", "eDensity", "hDensity", "ElectricField",
          "ElectrostaticPotential", "ConductionBandEnergy", "ValenceBandEnergy",
          "eCurrent", "hCurrent", "TotalCurrent",
        ],
      },
      contains: [
        hljs.COMMENT("#\\[", "\\]#", { scope: "meta" }),
        {
          scope: "meta",
          match: /^\s*#(?:define|if|ifdef|ifndef|elif|else|endif|include|setdep)\b[^\n]*/,
        },
        hljs.HASH_COMMENT_MODE,
        hljs.C_LINE_COMMENT_MODE,
        hljs.C_BLOCK_COMMENT_MODE,
        hljs.QUOTE_STRING_MODE,
        hljs.APOS_STRING_MODE,
        SWB_VAR,
        SCI_NUMBER,
      ],
    }),
  },
  {
    id: "sde",
    name: "Sentaurus SDE (Scheme)",
    aliases: ["scm", "sde-cmd", "sentaurus-sde", "scheme"],
    definition: (hljs) => ({
      name: "Sentaurus SDE (Scheme)",
      aliases: ["scm", "sde-cmd", "sentaurus-sde", "scheme"],
      case_insensitive: false,
      keywords: {
        $pattern: /[A-Za-z_][A-Za-z0-9_!?*:-]*/,
        keyword: [
          "define", "let", "let*", "letrec", "lambda", "if", "cond", "else",
          "begin", "set!", "do", "and", "or", "not", "list", "cons", "car",
          "cdr", "append", "for-each", "map", "display", "newline", "case",
          "when", "unless",
        ],
        built_in: [
          "find-edge-id", "find-face-id", "find-body-id", "find-region-id",
          "position", "gvector",
        ],
        literal: ["true", "false"],
      },
      contains: [
        hljs.COMMENT(";", "$"),
        hljs.C_BLOCK_COMMENT_MODE,
        hljs.QUOTE_STRING_MODE,
        SWB_VAR,
        { scope: "literal", match: /#[tf]\b/ },
        { scope: "built_in", match: /\b(?:sde|sdegeo|sdedr|sdepe|sdeio|sdeicwb|sdemesh):[A-Za-z0-9_-]+/ },
        SCI_NUMBER,
      ],
    }),
  },
  {
    id: "qe",
    name: "Quantum ESPRESSO (DFT)",
    aliases: ["pwscf", "pw.x", "espresso", "dft"],
    definition: (hljs) => ({
      name: "Quantum ESPRESSO (DFT)",
      aliases: ["pwscf", "pw.x", "espresso", "dft"],
      case_insensitive: true,
      keywords: {
        keyword: [
          "ATOMIC_SPECIES", "ATOMIC_POSITIONS", "K_POINTS", "ADDITIONAL_K_POINTS",
          "CELL_PARAMETERS", "CONSTRAINTS", "OCCUPATIONS", "ATOMIC_VELOCITIES",
          "ATOMIC_FORCES", "SOLVENTS", "HUBBARD", "BEGIN", "END",
          "BEGIN_PATH_INPUT", "END_PATH_INPUT", "BEGIN_ENGINE_INPUT",
          "END_ENGINE_INPUT", "BEGIN_POSITIONS", "END_POSITIONS",
          "FIRST_IMAGE", "INTERMEDIATE_IMAGE", "LAST_IMAGE",
        ],
        type: [
          "automatic", "gamma", "tpiba", "tpiba_b", "tpiba_c",
          "crystal", "crystal_b", "crystal_c", "bohr", "angstrom", "alat",
        ],
        built_in: [
          "calculation", "title", "prefix", "outdir", "pseudo_dir",
          "restart_mode", "wf_collect", "disk_io", "verbosity", "tstress",
          "tprnfor", "etot_conv_thr", "forc_conv_thr", "nstep", "ibrav",
          "celldm", "nat", "ntyp", "nbnd", "ecutwfc", "ecutrho",
          "occupations", "smearing", "degauss", "nspin",
          "starting_magnetization", "noncolin", "lspinorb", "input_dft",
          "vdw_corr", "lda_plus_u", "Hubbard_U", "nosym", "noinv",
          "electron_maxstep", "conv_thr", "mixing_mode", "mixing_beta",
          "diagonalization", "startingwfc", "startingpot", "ion_dynamics",
          "cell_dynamics", "press", "press_conv_thr", "cell_dofree",
          "fildos", "filband", "filproj", "Emin", "Emax", "DeltaE", "bz_sum",
          "ngauss", "plot_num", "filplot", "fileout", "iflag", "output_format",
          "tr2_ph", "fildyn", "ldisp", "nq1", "nq2", "nq3",
        ],
      },
      contains: [
        hljs.COMMENT("!", "$"),
        hljs.HASH_COMMENT_MODE,
        hljs.APOS_STRING_MODE,
        hljs.QUOTE_STRING_MODE,
        { scope: "section", match: /&[A-Za-z_][A-Za-z0-9_]*/ },
        { scope: "literal", match: /\.(?:true|false)\./i },
        SCI_NUMBER,
      ],
    }),
  },
  {
    id: "vasp",
    name: "VASP (INCAR/KPOINTS)",
    aliases: ["incar", "kpoints", "poscar"],
    definition: (hljs) => ({
      name: "VASP (INCAR/KPOINTS)",
      aliases: ["incar", "kpoints", "poscar"],
      case_insensitive: true,
      keywords: {
        built_in: [
          "SYSTEM", "ENCUT", "EDIFF", "EDIFFG", "ISMEAR", "SIGMA", "IBRION",
          "ISIF", "NSW", "POTIM", "PREC", "ALGO", "NELM", "NELMIN", "ISPIN",
          "MAGMOM", "LORBIT", "LREAL", "LWAVE", "LCHARG", "LAECHG", "IVDW",
          "GGA", "METAGGA", "LHFCALC", "HFSCREEN", "AEXX", "LDAU", "LDAUTYPE",
          "LDAUL", "LDAUU", "LDAUJ", "LSORBIT", "SAXIS", "KPAR", "NCORE",
          "NPAR", "NEDOS", "EMIN", "EMAX", "ICHARG", "ISTART", "IDIPOL",
          "LDIPOL", "LVTOT", "LVHAR", "LOPTICS", "NBANDS", "LMAXMIX",
          "ADDGRID", "LASPH",
        ],
        literal: [
          "Normal", "Fast", "Accurate", "VeryFast", "All", "Damped", "Auto",
          "Monkhorst-Pack", "Gamma", "Direct", "Cartesian",
        ],
      },
      contains: [
        hljs.HASH_COMMENT_MODE,
        hljs.COMMENT("!", "$"),
        hljs.QUOTE_STRING_MODE,
        hljs.APOS_STRING_MODE,
        { scope: "literal", match: /\.(?:true|false)\./i },
        SCI_NUMBER,
      ],
    }),
  },
  {
    id: "gnuplot",
    name: "Gnuplot (绘图)",
    aliases: ["gp", "plt"],
    definition: (hljs) => ({
      name: "Gnuplot (绘图)",
      aliases: ["gp", "plt"],
      case_insensitive: false,
      keywords: {
        keyword: [
          "set", "unset", "reset", "plot", "splot", "replot", "fit", "via",
          "using", "with", "title", "notitle", "every", "index", "smooth",
          "axes", "for", "do", "if", "else", "while", "load", "call",
          "pause", "print", "show", "stats", "multiplot",
        ],
        built_in: [
          "terminal", "term", "output", "xlabel", "ylabel", "zlabel",
          "xrange", "yrange", "zrange", "xtics", "ytics", "grid", "key",
          "style", "line", "linetype", "linewidth", "linecolor", "pointtype",
          "pointsize", "palette", "colorbox", "view", "pm3d", "contour",
          "arrow", "label", "size", "origin", "margin", "border", "logscale",
          "format", "datafile", "separator", "encoding", "pngcairo", "pdfcairo",
          "epscairo", "svg", "lines", "points", "linespoints", "impulses",
          "boxes", "filledcurves", "rgb", "lw", "lc", "lt", "pt", "ps", "u",
          "w", "t",
        ],
      },
      contains: [
        hljs.HASH_COMMENT_MODE,
        hljs.APOS_STRING_MODE,
        hljs.QUOTE_STRING_MODE,
        SCI_NUMBER,
      ],
    }),
  },
];
