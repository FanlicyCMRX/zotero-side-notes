import type { CodeCompletionItem } from "../types";
import { detectCodeLanguage, getCustomGrammarCompletions, listAvailableLanguages } from "./syntaxEngine";

// Keywords, builtins and types, respectively.
const js = "const let var function return async await import export default from new class extends this if else for while switch case break continue throw try catch finally typeof true false null undefined";
const c = "if else return for while do break continue switch case default struct enum typedef static const unsigned sizeof extern";
const dict: Record<string, string[]> = {
  python: ["def return import from as class self if elif else for in while try except finally raise with lambda yield async await pass break continue and or not is None True False global assert",
    "print range len enumerate zip sorted open input map filter sum min max abs isinstance super property", "int float bool str bytes list dict set tuple complex"],
  javascript: [js, "console document window fetch setTimeout JSON Math Promise Array Object String Number"],
  typescript: [js + " interface type implements declare keyof readonly private public enum", "console Promise Array Record Partial", "string number boolean unknown never any void"],
  bash: ["if then elif else fi for in do done while case esac function local export return", "echo printf read cd pwd exit source shift test unset set sbatch srun mpirun pw.x dos.x bands.x projwfc.x pp.x sdevice sprocess sde svisual #SBATCH"],
  sdevice: [
    "File Electrode Thermode Physics Plot CurrentPlot Math Solve Coupled Quasistationary Transient Goal Material MaterialInterface Region RegionInterface System Global",
    "DriftDiffusion Hydrodynamic Thermodynamic Poisson Electron Hole EffectiveIntrinsicDensity OldSlotboom BandGapNarrowing Mobility DopingDep HighFieldSaturation Enormal PhuMob Recombination SRH Auger Avalanche Band2Band Fermi Traps eBarrierTunneling hBarrierTunneling Extrapolate Derivatives Iterations Notdamped RelErrControl Method Pardiso ILS Number_of_Threads InitialStep MaxStep MinStep Voltage Workfunction Temperature Grid Doping Current Output Parameter @node@ @tdr@ @plot@",
  ],
  sde: [
    "define let let* letrec lambda if cond else begin set! do and or not list cons car cdr append for-each map display newline case when unless",
    "sde:clear sde:save-model sde:build-mesh sdegeo:create-rectangle sdegeo:create-cuboid sdegeo:create-polygon sdegeo:create-cylinder sdegeo:bool-unite sdegeo:bool-subtract sdegeo:define-contact-set sdegeo:set-current-contact-set sdegeo:define-2d-contact sdedr:define-constant-profile sdedr:define-constant-profile-region sdedr:define-gaussian-profile sdedr:define-refinement-window sdedr:define-refinement-size sdedr:define-refinement-placement sdedr:define-refinement-function sdepe:depo sdepe:etch position find-edge-id find-face-id find-region-id",
  ],
  tcl: [
    "proc set unset if elseif else for foreach while switch return expr puts source list lindex llength lappend array namespace variable",
    "init deposit etch implant diffuse photo mask grid refinebox pdbSet struct load_file create_plot create_curve export_curves set_plot_prop set_axis_prop select_plots get_variable_data",
  ],
  qe: [
    "&CONTROL &SYSTEM &ELECTRONS &IONS &CELL &DOS &BANDS &PROJWFC &INPUTPP &PLOT ATOMIC_SPECIES ATOMIC_POSITIONS K_POINTS CELL_PARAMETERS HUBBARD",
    "calculation prefix outdir pseudo_dir restart_mode verbosity tstress tprnfor ibrav celldm nat ntyp nbnd ecutwfc ecutrho occupations smearing degauss nspin starting_magnetization noncolin lspinorb input_dft vdw_corr conv_thr mixing_beta diagonalization ion_dynamics cell_dynamics fildos filband filproj Emin Emax DeltaE",
    "automatic gamma crystal crystal_b tpiba_b angstrom bohr alat scf nscf bands relax vc-relax .true. .false.",
  ],
  vasp: [
    "SYSTEM ENCUT EDIFF EDIFFG ISMEAR SIGMA IBRION ISIF NSW POTIM PREC ALGO NELM ISPIN MAGMOM LORBIT LREAL LWAVE LCHARG IVDW GGA LHFCALC HFSCREEN AEXX LDAU LDAUTYPE LDAUU LSORBIT KPAR NCORE NEDOS",
    "Accurate Normal Fast Gamma Monkhorst-Pack Direct Cartesian .TRUE. .FALSE.",
  ],
  gnuplot: [
    "set unset reset plot splot replot fit via using with title notitle every index smooth for if else while load print multiplot",
    "terminal output xlabel ylabel zlabel xrange yrange zrange xtics ytics grid key style linewidth linecolor pointtype pointsize palette pm3d logscale pngcairo pdfcairo svg lines linespoints points rgb",
  ],
  awk: [
    "BEGIN END if else for while do break continue next exit return",
    "print printf split sub gsub substr length index tolower toupper match NR NF FNR FS OFS ORS",
  ],
  makefile: [
    ".PHONY all clean install test ifeq ifneq ifdef ifndef else endif include export",
    "shell wildcard patsubst subst filter notdir dir addprefix addsuffix",
  ],
  c: [c, "printf scanf malloc free calloc memcpy strlen fopen fclose", "int char float double long short void size_t"],
  cpp: [c + " class namespace using template typename public private protected virtual constexpr auto nullptr new delete", "std cout cin endl printf make_unique", "int bool char float double void string vector map array"],
  fortran: ["program end subroutine function implicit none use module contains parameter intent call do if then else return allocate deallocate", "print write read sqrt sin cos exp", "integer real logical character complex double precision"],
  matlab: ["function end if elseif else for while switch case return break", "disp plot figure zeros ones length size linspace fprintf sqrt sum mean", "double single logical cell struct"],
  latex: ["\\begin \\end \\documentclass \\usepackage \\section \\subsection \\label \\ref \\cite \\includegraphics", "\\frac \\sqrt \\sum \\int \\alpha \\beta \\gamma \\delta \\theta \\lambda \\sigma \\pi \\infty \\left \\right \\mathbf \\mathrm \\text"],
  sql: ["SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE DROP ALTER JOIN LEFT RIGHT INNER ON AS GROUP BY ORDER HAVING LIMIT DISTINCT UNION AND OR NULL", "COUNT SUM AVG MIN MAX", "INTEGER VARCHAR TEXT DATE"],
  rust: ["fn let mut pub impl struct enum trait match use mod return if else loop for in while async await move", "println Some None Ok Err", "String Vec Option Result i32 u32 f64 bool usize"],
  go: ["package import func var const type struct interface return if else for range switch case defer go chan map", "make append len print println panic", "string bool int float64 error"],
  java: ["public static final private protected class extends implements interface new this return if else for while try catch throw import package", "System println Math", "String int void double boolean List Map"],
  css: ["color background background-color border border-radius display position margin padding width height font-size flex grid gap align-items justify-content", "calc var rgb rgba"],
  xml: ["html head title body div span script style link meta section article header footer table input button class href src id"],
  r: ["function if else for in while return library TRUE FALSE NULL", "print plot data.frame matrix length summary mean sum read.csv ggplot", "numeric character integer logical"],
  yaml: ["true false null yes no on off", "name version services environment steps runs"],
};

export function extractDocumentIdentifiers(code: string, excludeWord?: string): string[] {
  const words = new Set<string>();
  for (const [word] of code.matchAll(/\b[A-Za-z_]\w+\b/g)) {
    if (word !== excludeWord) words.add(word);
    if (words.size === 120) break;
  }
  return [...words];
}

export function getWordPrefixAtCaret(code: string, caretPos: number) {
  const end = Math.max(0, Math.min(caretPos, code.length));
  let start = end;
  while (start && /[\w:-]/.test(code[start - 1])) start--;
  while (start < end && /[:-]/.test(code[start])) start++;
  if (/\d/.test(code[start] ?? "")) start = end;
  if (start && /[\\$&@]/.test(code[start - 1])) start--;
  return { prefix: code.slice(start, end), start, end };
}

function rank(label: string, prefix: string) {
  if (label.startsWith(prefix)) return 0;
  const lower = label.toLowerCase(), query = prefix.toLowerCase();
  if (lower.startsWith(query)) return 1;
  if (lower.includes(query)) return 2;
  let index = -1;
  for (const ch of query) {
    index = lower.indexOf(ch, index + 1);
    if (index < 0) return -1;
  }
  return 3;
}

export function getCodeCompletions(code: string, caretPos: number, language: string, force = false) {
  const word = getWordPrefixAtCaret(code, caretPos);
  const { prefix } = word;
  const items: CodeCompletionItem[] = [];
  if (!force && !prefix) return { ...word, items };
  const lang = language.toLowerCase();
  const id = lang === "auto" ? detectCodeLanguage(code) :
    listAvailableLanguages().find(l => l.id === lang || l.aliases.includes(lang))?.id ?? "plaintext";
  const kinds = ["keyword", "builtin", "type"] as const;
  const seen = new Set<string>();
  const buckets: CodeCompletionItem[][] = [[], [], [], []];
  function add(item: CodeCompletionItem) {
    if (seen.has(item.label)) return;
    seen.add(item.label);
    const score = rank(item.label, prefix);
    if (score >= 0) buckets[score].push(item);
  }
  dict[id]?.forEach((words, i) => {
    for (const label of words.split(" ")) add({ label, kind: kinds[i] });
  });
  getCustomGrammarCompletions(id).forEach(add);
  const sigil = /^[\\$&@]/.exec(prefix)?.[0] ?? "";
  for (const name of extractDocumentIdentifiers(code, prefix.slice(sigil.length))) {
    add({ label: sigil + name, kind: "identifier" });
  }
  return { ...word, items: buckets.flat().slice(0, 10) };
}

export function applyCodeCompletion(code: string, start: number, end: number, item: CodeCompletionItem) {
  const text = item.insertText ?? item.label;
  return { value: code.slice(0, start) + text + code.slice(end), caret: start + text.length };
}
