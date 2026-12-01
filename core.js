/* Radar Neuro — núcleo compartilhado (navegador e Node).
   Lista de periódicos, taxonomia, classificação e acesso ao NCBI E-utilities.
   Usado por index.html (via <script src>) e por scripts/build-feed.js. */
"use strict";

/* ============================ Config ============================ */
const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
// O NCBI pede que toda requisição identifique a ferramenta e um contato; sem isso
// o bloqueio por abuso é mais agressivo. Não usamos e-mail pessoal.
const NCBI_ID = "&tool=radar-neuro&email=radar-neuro%40users.noreply.github.com";

// Vias de acesso ao E-utilities. A direta é sempre a preferida (o NCBI envia
// Access-Control-Allow-Origin:*); os proxies CORS públicos só entram quando a
// via direta falha repetidamente (rede corporativa, bloqueio de IP, extensão).
// Uma via que falha é "posta de molho" por alguns minutos, para que as demais
// consultas não percam tempo com ela.
const ROUTES = [
  {id:"direct",     direct:true,  wrap:u => u},
  {id:"allorigins", direct:false, wrap:u => "https://api.allorigins.win/raw?url=" + encodeURIComponent(u)},
  {id:"codetabs",   direct:false, wrap:u => "https://api.codetabs.com/v1/proxy/?quest=" + encodeURIComponent(u)},
  {id:"corsproxy",  direct:false, wrap:u => "https://corsproxy.io/?url=" + encodeURIComponent(u)},
].filter(r => r.direct || typeof window!=="undefined");   // no Node (servidor) só a via direta

const RETMAX_PER_JOURNAL = 30;      // artigos mais recentes por periódico
const FETCH_BATCH = 200;            // PMIDs por chamada ao efetch/esummary
const T_SEARCH = 15000;             // timeout por tentativa (ms)
const T_FETCH = 45000;
const CACHE_TTL = 6 * 3600 * 1000;  // 6 h
const PREFS = "radarneuro.v2";      // chave NCBI e janela (mantidas da versão anterior)
const DATA = "radarneuro.v3:data:"; // cache dos artigos (por janela)

// Os 50 periódicos de neurologia clínica mais citados (ordem ~ JIF 2024).
// `ta` = abreviação NLM usada na busca PubMed (campo [ta]); `hint` reforça
// a classificação quando o periódico é fortemente ligado a uma subespecialidade.
const JOURNALS = [
  {ta:"Lancet Neurol", name:"The Lancet Neurology", hint:null},
  {ta:"Nat Rev Neurol", name:"Nature Reviews Neurology", hint:null},
  {ta:"JAMA Neurol", name:"JAMA Neurology", hint:null},
  {ta:"Neuro Oncol", name:"Neuro-Oncology", hint:"ONC"},
  {ta:"Brain", name:"Brain", hint:null},
  {ta:"Alzheimers Dement", name:"Alzheimer's & Dementia", hint:"COG"},
  {ta:"Sleep Med Rev", name:"Sleep Medicine Reviews", hint:"SON"},
  {ta:"Acta Neuropathol", name:"Acta Neuropathologica", hint:null},
  {ta:"Stroke", name:"Stroke", hint:"AVC"},
  {ta:"Int J Stroke", name:"International Journal of Stroke", hint:"AVC"},
  {ta:"J Stroke", name:"Journal of Stroke", hint:"AVC"},
  {ta:"Neurology", name:"Neurology", hint:null},
  {ta:"Brain Stimul", name:"Brain Stimulation", hint:null},
  {ta:"J Headache Pain", name:"The Journal of Headache and Pain", hint:"CEF"},
  {ta:"J Prev Alzheimers Dis", name:"J. Prevention of Alzheimer's Disease (JPAD)", hint:"COG"},
  {ta:"Ann Neurol", name:"Annals of Neurology", hint:null},
  {ta:"Mov Disord", name:"Movement Disorders", hint:"MOV"},
  {ta:"Alzheimers Res Ther", name:"Alzheimer's Research & Therapy", hint:"COG"},
  {ta:"Neurol Neuroimmunol Neuroinflamm", name:"Neurology – Neuroimmunology & Neuroinflammation", hint:"DES"},
  {ta:"J Neurol Neurosurg Psychiatry", name:"J Neurol Neurosurg Psychiatry (JNNP)", hint:null},
  {ta:"CNS Drugs", name:"CNS Drugs", hint:null},
  {ta:"Neurotherapeutics", name:"Neurotherapeutics", hint:null},
  {ta:"Epilepsia", name:"Epilepsia", hint:"EPI"},
  {ta:"Epilepsy Curr", name:"Epilepsy Currents", hint:"EPI"},
  {ta:"Brain Pathol", name:"Brain Pathology", hint:null},
  {ta:"Pain", name:"Pain", hint:"CEF"},
  {ta:"Curr Neurol Neurosci Rep", name:"Current Neurology and Neuroscience Reports", hint:null},
  {ta:"Mult Scler", name:"Multiple Sclerosis Journal", hint:"DES"},
  {ta:"Sleep", name:"Sleep", hint:"SON"},
  {ta:"Stroke Vasc Neurol", name:"Stroke and Vascular Neurology", hint:"AVC"},
  {ta:"Neurol Ther", name:"Neurology and Therapy", hint:null},
  {ta:"Spine J", name:"The Spine Journal", hint:null},
  {ta:"Cephalalgia", name:"Cephalalgia", hint:"CEF"},
  {ta:"J Neurol", name:"Journal of Neurology", hint:null},
  {ta:"Eur Stroke J", name:"European Stroke Journal", hint:"AVC"},
  {ta:"Curr Opin Neurol", name:"Current Opinion in Neurology", hint:null},
  {ta:"Transl Stroke Res", name:"Translational Stroke Research", hint:"AVC"},
  {ta:"Dev Med Child Neurol", name:"Developmental Medicine & Child Neurology", hint:"NPE"},
  {ta:"J Neurol Phys Ther", name:"Journal of Neurologic Physical Therapy", hint:"RHB"},
  {ta:"J Pain", name:"The Journal of Pain", hint:"CEF"},
  {ta:"Neuroepidemiology", name:"Neuroepidemiology", hint:null},
  {ta:"Headache", name:"Headache: The Journal of Head and Face Pain", hint:"CEF"},
  {ta:"J Neurodev Disord", name:"Journal of Neurodevelopmental Disorders", hint:"NPE"},
  {ta:"J Neural Transm (Vienna)", name:"Journal of Neural Transmission", hint:null},
  // Periódicos especializados em Transtornos do Movimento (fora do top-50 por citação,
  // mantidos pelo foco do app)
  {ta:"Mov Disord Clin Pract", name:"Movement Disorders Clinical Practice", hint:"MOV"},
  {ta:"Parkinsonism Relat Disord", name:"Parkinsonism & Related Disorders", hint:"MOV"},
  {ta:"J Parkinsons Dis", name:"Journal of Parkinson's Disease", hint:"MOV"},
  {ta:"NPJ Parkinsons Dis", name:"npj Parkinson's Disease", hint:"MOV"},
];

/* Two-level taxonomy.
   Level 1 = subespecialidade (channel). Level 2 = grupo de doenças (group, g[]).
   `kw` on a channel are broad terms; `kw` on a group are the specific disease terms.
   A channel matches if its own kw OR any of its groups' kw hit the title.
   Classification is heuristic (title-only) and multi-rótulo: um artigo pode
   pertencer a 2–3 subespecialidades e carregar vários grupos de doenças. */
const CHANNELS = [
  {code:"CEF", name:"Cefaleia e Dor",
   kw:["headache","migraine","cephalalgia","CGRP","cluster headache","trigeminal neuralgia","medication overuse","neuropathic pain"],
   g:[
    {code:"migranea", name:"Migrânea", kw:["migraine","migrainous","migraine aura","vestibular migraine","hemiplegic migraine","CGRP","*gepant","*ditan"]},
    {code:"tensional", name:"Cefaleia tipo-tensional", kw:["tension-type headache","tension headache"]},
    {code:"tac", name:"Trigêmino-autonômicas", kw:["cluster headache","trigeminal autonomic","paroxysmal hemicrania","hemicrania continua","SUNCT","SUNA"]},
    {code:"secundaria", name:"Cefaleias secundárias", kw:["secondary headache","thunderclap headache","post-traumatic headache","spontaneous intracranial hypotension","low pressure headache"]},
    {code:"mou", name:"Uso excessivo de medicação", kw:["medication overuse","medication-overuse"]},
    {code:"neuralgia", name:"Neuralgias cranianas", kw:["trigeminal neuralgia","occipital neuralgia","glossopharyngeal neuralgia","cranial neuralgia"]},
    {code:"dorneuro", name:"Dor neuropática", kw:["neuropathic pain","central pain","postherpetic neuralgia","chronic pain","painful neuropathy"]},
   ]},
  {code:"AVC", name:"Cerebrovascular / AVC",
   kw:["stroke","ischemic","ischaemic","hemorrhage","haemorrhage","thrombectomy","thrombolysis","thrombolytic","cerebrovascular","carotid","aneurysm","intracerebral","subarachnoid","alteplase","tenecteplase","recanalization","transient ischemic attack","moyamoya"],
   g:[
    {code:"isquemico", name:"AVC isquêmico", kw:["ischemic stroke","ischaemic stroke","acute ischemic","thrombectomy","thrombolysis","alteplase","tenecteplase","recanalization","large vessel occlusion","reperfusion","transient ischemic attack"]},
    {code:"hip", name:"Hemorragia intraparenquimatosa", kw:["intracerebral hemorrhage","intracerebral haemorrhage","intraparenchymal hemorrhage"]},
    {code:"hsa", name:"HSA / aneurismas", kw:["subarachnoid hemorrhage","subarachnoid haemorrhage","aneurysm","aneurysmal"]},
    {code:"pequenosvasos", name:"Doença de pequenos vasos", kw:["small vessel disease","cerebral microbleeds","leukoaraiosis","cadasil","white matter hyperintensit*"]},
    {code:"tvc", name:"Trombose venosa cerebral", kw:["cerebral venous thrombosis","venous sinus thrombosis","CVST"]},
    {code:"malformacoes", name:"Malformações vasculares", kw:["arteriovenous malformation","cavernoma","cavernous malformation","dural fistula","moyamoya"]},
    {code:"prevencao", name:"Prevenção e risco vascular", kw:["stroke prevention","secondary prevention","vascular risk","carotid stenosis","atrial fibrillation","anticoagulation"]},
   ]},
  {code:"EPI", name:"Epilepsia",
   kw:["epilep*","seizure","convuls*","status epilepticus","antiseizure","antiepileptic","EEG","temporal lobe","SUDEP","ictal","interictal"],
   g:[
    {code:"focal", name:"Epilepsias focais", kw:["focal epilepsy","focal seizure","temporal lobe epilepsy"]},
    {code:"generalizada", name:"Epilepsias generalizadas", kw:["generalized epilepsy","generalised epilepsy","absence seizure","juvenile myoclonic"]},
    {code:"estrutural", name:"Epilepsias estruturais", kw:["focal cortical dysplasia","hippocampal sclerosis","mesial temporal sclerosis","structural epilepsy"]},
    {code:"genetica", name:"Epilepsias genéticas", kw:["genetic epilepsy","dravet","SCN1A","developmental and epileptic encephalopathy","lennox-gastaut"]},
    {code:"autoimune", name:"Autoimunes / inflamatórias", kw:["autoimmune epilepsy","autoimmune-associated epilepsy","rasmussen"]},
    {code:"statusep", name:"Estado de mal epiléptico", kw:["status epilepticus"]},
    {code:"cirurgica", name:"Cirúrgica / refratária", kw:["drug-resistant epilepsy","refractory epilepsy","epilepsy surgery","vagus nerve stimulation","responsive neurostimulation","SUDEP"]},
   ]},
  {code:"MOV", name:"Transtornos do Movimento",
   kw:["parkinson","parkinsonism","parkinsonian","dystonia","dystonic","tremor","ataxia","ataxic","chorea","choreic","huntington","dyskinesia","dyskinetic","myoclonus","myoclonic","tourette","restless legs","deep brain stimulation","DBS","levodopa","dopaminergic","basal ganglia","freezing of gait","bradykinesia","substantia nigra","multiple system atrophy","MSA","progressive supranuclear palsy","PSP","corticobasal","wilson disease","botulinum","essential tremor","alpha-synuclein","synucleinopathy","nigrostriatal","hemifacial spasm","gait disorder"],
   g:[
    {code:"parkinson", name:"Doença de Parkinson", kw:["parkinson's disease","parkinson disease","levodopa","dopaminergic","deep brain stimulation","nigrostriatal","motor fluctuations","alpha-synuclein","synucleinopathy","bradykinesia"]},
    {code:"atipico", name:"Parkinsonismos atípicos", kw:["multiple system atrophy","MSA","progressive supranuclear palsy","PSP","corticobasal","atypical parkinsonism"]},
    {code:"tremor", name:"Tremores", kw:["essential tremor","tremor"]},
    {code:"distonia", name:"Distonias", kw:["dystonia","dystonic","cervical dystonia","blepharospasm","botulinum"]},
    {code:"coreia", name:"Coreias e Huntington", kw:["chorea","choreic","huntington","ballism"]},
    {code:"pernas", name:"Pernas inquietas", kw:["restless legs","willis-ekbom"]},
    {code:"ataxia", name:"Ataxias", kw:["ataxia","ataxic","spinocerebellar","friedreich"]},
    {code:"funcional", name:"Funcionais e iatrogênicos", kw:["functional movement","psychogenic movement","tardive","drug-induced parkinsonism"]},
   ]},
  {code:"COG", name:"Demência e Cognição",
   kw:["alzheimer","dementia","cognitive","cognition","amyloid","tau","tauopathy","frontotemporal","lewy bod*","mild cognitive impairment","neuropsycholog*","primary progressive aphasia","neurodegener*","apolipoprotein","MCI"],
   g:[
    {code:"alzheimer", name:"Doença de Alzheimer", kw:["alzheimer","amyloid","anti-amyloid","lecanemab","donanemab","apolipoprotein"]},
    {code:"vascular", name:"Demência vascular e mista", kw:["vascular dementia","mixed dementia"]},
    {code:"lewy", name:"Demência com corpos de Lewy", kw:["lewy bod*","dementia with lewy"]},
    {code:"ftd", name:"Degeneração frontotemporal", kw:["frontotemporal","primary progressive aphasia","FTD"]},
    {code:"mci", name:"Comprometimento cognitivo leve", kw:["mild cognitive impairment","MCI","subjective cognitive"]},
    {code:"rapida", name:"Rapidamente progressivas / priônicas", kw:["rapidly progressive dementia","creutzfeldt","prion"]},
    {code:"biomarcador", name:"Biomarcadores e neuroimagem", kw:["biomarker","plasma p-tau","amyloid PET","neurofilament","cerebrospinal fluid biomarker"]},
   ]},
  {code:"EMG", name:"Neuromuscular",
   kw:["neuropathy","polyneuropathy","myopathy","myasthenia","amyotrophic lateral sclerosis","motor neuron","muscular dystrophy","guillain","CIDP","neuromuscular","nerve conduction","charcot-marie","spinal muscular atrophy","radiculopathy","peripheral nerve","ALS","myositis"],
   g:[
    {code:"neuropatia", name:"Neuropatias periféricas", kw:["peripheral neuropathy","polyneuropathy","diabetic neuropathy","small fiber neuropathy"]},
    {code:"mnd", name:"Neurônio motor (ELA)", kw:["amyotrophic lateral sclerosis","ALS","motor neuron disease","primary lateral sclerosis"]},
    {code:"jne", name:"Junção neuromuscular", kw:["myasthenia","neuromuscular junction","lambert-eaton"]},
    {code:"miopatia", name:"Miopatias e distrofias", kw:["myopathy","muscular dystrophy","myositis","inclusion body myositis","duchenne","dystrophinopathy"]},
    {code:"imuno", name:"Imunomediadas (GBS/CIDP)", kw:["guillain","CIDP","chronic inflammatory demyelinating polyneuropathy"]},
    {code:"hereditaria", name:"Neuropatias hereditárias", kw:["charcot-marie","hereditary neuropathy","CMT","transthyretin amyloid","hATTR"]},
    {code:"plexo", name:"Plexopatias e mononeuropatias", kw:["plexopathy","brachial plexus","mononeuropathy","carpal tunnel","radiculopathy"]},
   ]},
  {code:"DES", name:"Neuroimunologia / Desmielinizantes",
   kw:["multiple sclerosis","demyelinat*","neuromyelitis","NMOSD","MOGAD","optic neuritis","autoimmune encephalitis","neuroinflammat*","oligoclonal","relapsing","disease-modifying","paraneoplastic"],
   g:[
    {code:"em", name:"Esclerose múltipla", kw:["multiple sclerosis","relapsing","disease-modifying","oligoclonal"]},
    {code:"nmosd", name:"NMOSD", kw:["neuromyelitis","NMOSD","aquaporin"]},
    {code:"mogad", name:"MOGAD", kw:["MOGAD","MOG antibody","myelin oligodendrocyte"]},
    {code:"adem", name:"ADEM", kw:["acute disseminated encephalomyelitis","ADEM"]},
    {code:"encefalite", name:"Encefalites autoimunes", kw:["autoimmune encephalitis","anti-NMDA","NMDA receptor","LGI1","CASPR2"]},
    {code:"paraneo", name:"Paraneoplásicas", kw:["paraneoplastic"]},
   ]},
  {code:"ONC", name:"Neuro-oncologia",
   kw:["glioma","glioblastoma","brain tumor","brain tumour","meningioma","neuro-oncolog*","astrocytoma","brain metastas*","CNS lymphoma","IDH-mutant","schwannoma","pituitary"],
   g:[
    {code:"glioma", name:"Gliomas", kw:["glioma","glioblastoma","astrocytoma","IDH-mutant","oligodendroglioma"]},
    {code:"meningioma", name:"Meningiomas", kw:["meningioma"]},
    {code:"metastase", name:"Metástases do SNC", kw:["brain metastas*","leptomeningeal","CNS lymphoma"]},
    {code:"nervo", name:"Tumores de nervos periféricos", kw:["schwannoma","nerve sheath tumor","neurofibroma*"]},
    {code:"base", name:"Hipofisários / base de crânio", kw:["pituitary","skull base","craniopharyngioma"]},
    {code:"neurotox", name:"Complicações / neurotoxicidade", kw:["neurotoxicity","chemotherapy-induced","immune effector cell-associated neurotoxicity","CAR-T"]},
   ]},
  {code:"SON", name:"Medicina do Sono",
   kw:["insomnia","narcolepsy","circadian","obstructive sleep apnea","sleep apnea","sleep apnoea","REM sleep","hypersomnia","parasomnia","sleep disorder","cataplexy"],
   g:[
    {code:"insonia", name:"Insônia", kw:["insomnia"]},
    {code:"apneia", name:"Distúrbios respiratórios (apneia)", kw:["sleep apnea","sleep apnoea","obstructive sleep","OSA","sleep-disordered breathing"]},
    {code:"narcolepsia", name:"Hipersonias e narcolepsia", kw:["narcolepsy","hypersomnia","cataplexy"]},
    {code:"parassonia", name:"Parassonias (RBD)", kw:["parasomnia","REM sleep behavior","REM sleep behaviour","RBD"]},
    {code:"circadiano", name:"Ritmo circadiano", kw:["circadian"]},
    {code:"movsono", name:"Movimento relacionado ao sono", kw:["periodic limb movement","restless legs"]},
   ]},
  {code:"INF", name:"Neuroinfectologia",
   kw:["meningitis","encephalitis","neurosyphilis","prion","creutzfeldt","neurocysticercosis","cerebral malaria","progressive multifocal","tuberculous meningitis","cryptococcal","HIV","HTLV"],
   g:[
    {code:"meningoenc", name:"Meningites e encefalites", kw:["meningitis","encephalitis"]},
    {code:"viral", name:"Virais (HIV, HTLV, herpes)", kw:["HIV","HTLV","herpes simplex","viral encephalitis"]},
    {code:"parasitaria", name:"Parasitárias", kw:["neurocysticercosis","cerebral malaria","chagas","toxoplasm*"]},
    {code:"bacteriana", name:"Bacterianas", kw:["neurosyphilis","tuberculous meningitis","neurotuberculosis","lyme"]},
    {code:"fungica", name:"Fúngicas / oportunistas", kw:["cryptococcal","progressive multifocal","PML","fungal infection"]},
    {code:"prion", name:"Priônicas", kw:["prion","creutzfeldt"]},
   ]},
  {code:"DAU", name:"Neurologia Autonômica (disautonomias)",
   kw:["dysautonomia","autonomic failure","autonomic neuropathy","orthostatic hypotension","syncope","postural tachycardia","POTS","baroreflex","orthostatic intolerance"],
   g:[
    {code:"sincope", name:"Síncope e intolerância ortostática", kw:["syncope","orthostatic intolerance"]},
    {code:"pots", name:"POTS", kw:["postural tachycardia","POTS"]},
    {code:"falencia", name:"Falência autonômica / HO neurogênica", kw:["autonomic failure","orthostatic hypotension","neurogenic orthostatic"]},
    {code:"periferica", name:"Disautonomias periféricas", kw:["autonomic neuropathy","small fiber autonomic"]},
   ]},
  {code:"NIC", name:"Neurocrítico / Neurointensivismo",
   kw:["traumatic brain injury","intracranial pressure","neurocritical","neurointensive","brain death","coma","decompressive craniectomy","disorders of consciousness","spinal cord injury"],
   g:[
    {code:"tce", name:"Lesão cerebral traumática (TCE)", kw:["traumatic brain injury","TBI","head injury","concussion"]},
    {code:"pic", name:"Hipertensão intracraniana", kw:["intracranial pressure","intracranial hypertension","decompressive craniectomy","cerebral edema","cerebral oedema"]},
    {code:"coma", name:"Coma e prognóstico", kw:["coma","disorders of consciousness","post-cardiac arrest","hypoxic-ischemic","brain death","prognostication"]},
    {code:"medula", name:"Lesão medular aguda", kw:["spinal cord injury","acute myelopathy"]},
    {code:"neuromonit", name:"Neuromonitorização", kw:["neuromonitoring","multimodal monitoring"]},
   ]},
  {code:"RHB", name:"Neurorreabilitação",
   kw:["rehabilitation","neurorehabilitation","spasticity","dysphagia","brain-computer interface","motor recovery","neuromodulation"],
   g:[
    {code:"avcrhb", name:"Reabilitação do AVC", kw:["stroke rehabilitation","post-stroke","motor recovery","upper limb recovery"]},
    {code:"espasticidade", name:"Espasticidade", kw:["spasticity"]},
    {code:"cognitivarhb", name:"Reabilitação cognitiva", kw:["cognitive rehabilitation"]},
    {code:"marcha", name:"Marcha e neuromodulação", kw:["gait training","robotic rehabilitation","brain-computer interface","transcranial stimulation","exoskeleton","neuromodulation"]},
    {code:"disfagia", name:"Disfagia e fala", kw:["dysphagia","aphasia rehabilitation","speech therapy"]},
   ]},
  {code:"NOF", name:"Neuro-oftalmologia",
   kw:["optic neuritis","optic neuropathy","papilledema","papilloedema","diplopia","ophthalmoplegia","ocular motor","visual field","internuclear ophthalmoplegia"],
   g:[
    {code:"neuriteoptica", name:"Neurite óptica", kw:["optic neuritis"]},
    {code:"neuropatiaoptica", name:"Neuropatias ópticas", kw:["optic neuropathy","ischemic optic","NAION","leber hereditary optic"]},
    {code:"motilidade", name:"Motilidade ocular / diplopia", kw:["diplopia","ophthalmoplegia","ocular motor","internuclear ophthalmoplegia","third nerve palsy","sixth nerve palsy"]},
    {code:"papiledema", name:"Papiledema / HII", kw:["papilledema","papilloedema","idiopathic intracranial hypertension","pseudotumor cerebri"]},
    {code:"pupila", name:"Pupila e via visual", kw:["pupillary","horner","visual field","homonymous hemianopia"]},
   ]},
  {code:"NOT", name:"Neuro-otologia",
   kw:["vertigo","dizziness","vestibular","nystagmus","meniere","benign paroxysmal positional","tinnitus","hearing loss"],
   g:[
    {code:"vertigem", name:"Vertigem e tontura", kw:["vertigo","dizziness"]},
    {code:"bppv", name:"VPPB", kw:["benign paroxysmal positional","BPPV"]},
    {code:"meniere", name:"Doença de Ménière", kw:["meniere"]},
    {code:"neuritevest", name:"Neurite vestibular", kw:["vestibular neuritis","labyrinthitis"]},
    {code:"central", name:"Vertigem central / nistagmo", kw:["nystagmus","central vertigo","downbeat","vestibular migraine"]},
    {code:"audicao", name:"Zumbido / perda auditiva", kw:["tinnitus","hearing loss","sensorineural"]},
   ]},
  {code:"NGE", name:"Neurogenética",
   kw:["repeat expansion","leukodystrophy","leukoencephalopathy","mitochondrial","inborn error","hereditary spastic paraplegia","gene therapy","antisense oligonucleotide","genotype-phenotype"],
   g:[
    {code:"repeticao", name:"Doenças de repetição", kw:["repeat expansion","CAG repeat","trinucleotide","myotonic dystrophy"]},
    {code:"leuco", name:"Leucodistrofias", kw:["leukodystrophy","leukoencephalopathy"]},
    {code:"mito", name:"Mitocondriais", kw:["mitochondrial","MELAS","mitochondrial encephalopathy"]},
    {code:"metabolico", name:"Erros inatos do metabolismo", kw:["inborn error","lysosomal storage","metabolic disorder"]},
    {code:"hsp", name:"Paraparesias espásticas hereditárias", kw:["hereditary spastic paraplegia","spastic paraparesis"]},
    {code:"terapiagenica", name:"Testes genéticos / terapia gênica", kw:["gene therapy","antisense oligonucleotide","genetic testing","genotype-phenotype"]},
   ]},
  {code:"NPE", name:"Neuropediatria",
   kw:["pediatric","paediatric","children","childhood","neonatal","infantile","cerebral palsy","developmental delay"],
   g:[
    {code:"desenvolvimento", name:"Encefalopatias do desenvolvimento", kw:["developmental encephalopathy","developmental delay","developmental and epileptic encephalopathy"]},
    {code:"epipediatrica", name:"Epilepsias pediátricas", kw:["infantile spasms","west syndrome","childhood epilepsy","pediatric epilepsy"]},
    {code:"pc", name:"Paralisia cerebral", kw:["cerebral palsy"]},
    {code:"neurodes", name:"Neurodesenvolvimento", kw:["autis*","attention-deficit","ADHD","neurodevelopmental disorder"]},
    {code:"nmped", name:"Neuromusculares pediátricas", kw:["spinal muscular atrophy","SMA","duchenne"]},
   ]},
  {code:"GER", name:"Neurologia Geral", kw:[], g:[]},
];
/* ============================ Taxonomy compile ============================ */
// Versão dos dados em cache: muda sozinha quando a lista de periódicos ou a
// taxonomia é editada, para que artigos classificados com regras antigas não
// continuem aparecendo.
function hashStr(s){ let h=5381; for(let i=0;i<s.length;i++) h=((h<<5)+h+s.charCodeAt(i))|0; return (h>>>0).toString(36); }
const DATA_VERSION = "3." + hashStr(JSON.stringify([JOURNALS, CHANNELS]));

const CHAN_BY_CODE = Object.fromEntries(CHANNELS.map(c=>[c.code,c]));
const CHAN_ORDER = Object.fromEntries(CHANNELS.map((c,i)=>[c.code,i]));
const GROUP_NAME = {}; // "CHAN:group" -> nome legível
for(const ch of CHANNELS) for(const g of (ch.g||[])) GROUP_NAME[ch.code+":"+g.code]=g.name;
const JOURNAL_BY_TA = Object.fromEntries(JOURNALS.map(j=>[j.ta,j]));

/* Regras de correspondência das palavras-chave:
   - termo comum  -> palavra inteira, sem diferenciar maiúsculas, aceitando plural
                     (seizure/seizures, neuropathy/neuropathies, Alzheimer's);
   - termo*       -> radical (epilep* = epilepsy, epileptic, epileptiform…);
   - *termo       -> sufixo (*gepant = atogepant, rimegepant…);
   - SIGLA        -> só em maiúsculas e como palavra isolada (SMA ≠ "small",
                     POTS ≠ "pots", ALS ≠ "also"); aceita plural "s" (EEGs).
   O texto é normalizado antes (acentos removidos, α→alpha, β→beta, traços). */
function reEsc(s){ return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); }
function kwPattern(kw){
  let core = String(kw).trim();
  const acronym = /[A-Z]/.test(core) && !/[a-z]/.test(core);
  let pre = "", stem = false;
  if(core.startsWith("*")){ pre = "[a-z0-9]*"; core = core.slice(1); }
  if(core.endsWith("*")){ stem = true; core = core.slice(0,-1); }
  if(!core) return null;
  if(acronym){
    return {cs:true, src:"(?:^|[^A-Za-z0-9])" + pre + reEsc(core) + (stem ? "[A-Za-z0-9]*" : "s?") + "(?![A-Za-z0-9])"};
  }
  core = core.toLowerCase();
  let body;
  if(stem) body = reEsc(core) + "[a-z0-9]*";
  else if(/[^aeiou]y$/.test(core)) body = reEsc(core.slice(0,-1)) + "(?:y|ies)";
  else body = reEsc(core) + "(?:s|es)?";
  const lead = /^[a-z0-9]/.test(core) || pre ? "\\b" : "";
  return {cs:false, src: lead + pre + body + (/[a-z0-9]$/.test(core) ? "\\b" : "")};
}
function compile(kws){
  const ci=[], cs=[];
  for(const kw of (kws||[])){ const p=kwPattern(kw); if(p) (p.cs?cs:ci).push(p.src); }
  return {
    ci:  ci.length ? new RegExp(ci.join("|"), "i")  : null,
    cs:  cs.length ? new RegExp(cs.join("|"))       : null,
    ciG: ci.length ? new RegExp(ci.join("|"), "gi") : null,
    csG: cs.length ? new RegExp(cs.join("|"), "g")  : null,
  };
}
function mTest(m, t){ return !!t && ((m.ci && m.ci.test(t)) || (m.cs && m.cs.test(t))); }
function mCount(m, t){
  if(!t) return 0;
  let n = 0;
  if(m.ciG) n += (t.match(m.ciG)||[]).length;
  if(m.csG) n += (t.match(m.csG)||[]).length;
  return n;
}
for(const ch of CHANNELS){
  ch.g = ch.g || [];
  ch._m = compile(ch.kw);
  ch._all = compile(ch.kw.concat(...ch.g.map(g=>g.kw)));
  for(const g of ch.g) g._m = compile(g.kw);
}

function normText(s){
  return String(s||"")
    .replace(/α/g,"alpha").replace(/β/g,"beta").replace(/γ/g,"gamma").replace(/κ/g,"kappa")
    .normalize("NFD").replace(/[̀-ͯ]/g,"")
    .replace(/[‐-―−]/g,"-").replace(/[‘’ʼ]/g,"'")
    .replace(/\s+/g," ");
}

/* Classificação em dois níveis, multi-rótulo.
   Evidências (pesos): título (mais forte) > MeSH/palavras-chave dos autores >
   menções no resumo > periódico especializado (hint). */
function classify(rec, hint){
  const title = normText(rec.title);
  const terms = normText((rec.mesh||[]).concat(rec.keywords||[]).join(" ; "));
  const abs = normText(rec.abstract);
  const scores = {};
  const cand = [];
  for(const ch of CHANNELS){
    if(!ch.kw.length && !ch.g.length) continue;
    let s = 0;
    const tB = mTest(ch._m, title);
    const tG = ch.g.some(g=>mTest(g._m, title));
    if(tB) s += 2;
    if(tG) s += 2;
    if(mTest(ch._all, terms)) s += 2;
    s += 0.5 * Math.min(mCount(ch._all, abs), 4);
    if(hint===ch.code) s += 1.5;
    if(s>0){ scores[ch.code]=s; cand.push(ch.code); }
  }
  cand.sort((a,b)=> (scores[b]-scores[a]) || (CHAN_ORDER[a]-CHAN_ORDER[b]));
  const best = cand.length ? scores[cand[0]] : 0;
  let tags = cand.filter(c=>scores[c]>=2 && scores[c]>=0.4*best).slice(0,3);
  if(!tags.length){
    if(hint && CHAN_BY_CODE[hint]) tags=[hint];
    else if(best>=1) tags=[cand[0]];
    else tags=["GER"];
  }
  const topics = [];
  for(const code of tags){
    const ch = CHAN_BY_CODE[code];
    for(const g of ch.g){
      if(mTest(g._m, title) || mTest(g._m, terms) || mCount(g._m, abs)>=2)
        topics.push({chan:code, code:g.code, name:g.name});
    }
  }
  topics.sort((a,b)=>CHAN_ORDER[a.chan]-CHAN_ORDER[b.chan]);
  return {primary:tags[0], tags, topics};
}

const MONTHS = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
const MON_EN = {jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11,
                spring:2,summer:5,fall:8,autumn:8,winter:11};


/* ============================ Networking ============================ */
// A interface substitui este getter; no Node vale a variável NCBI_API_KEY.
let apiKeyGetter = () => (typeof process!=="undefined" && process.env && process.env.NCBI_API_KEY) || "";
function apiKey(){ try{ return String(apiKeyGetter() || "").trim(); }catch(e){ return ""; } }

class NetErr extends Error{
  // kind: rate | net | timeout | server | route | fatal | abort
  constructor(msg, kind){ super(msg); this.kind = kind; }
}
const abortErr = () => new NetErr("cancelado", "abort");

function sleep(ms, signal){
  return new Promise((res, rej)=>{
    if(signal && signal.aborted) return rej(abortErr());
    const t = setTimeout(()=>{ if(signal) signal.removeEventListener("abort", onA); res(); }, ms);
    function onA(){ clearTimeout(t); rej(abortErr()); }
    if(signal) signal.addEventListener("abort", onA, {once:true});
  });
}

// Limitador global: o NCBI aceita 3 req/s sem chave e 10 req/s com chave.
// Toda tentativa (direta ou via proxy, que também chega ao NCBI) passa por aqui.
// Em caso de HTTP 429 o intervalo aumenta e depois volta ao normal aos poucos.
const limiter = (()=>{
  let next = 0, penalty = 1;
  return {
    // A penalidade só vale para a via direta (é o IP do usuário que o NCBI limita).
    async wait(signal, direct){
      const base = apiKey() ? 110 : 360;
      const gap = Math.round(base * (direct ? penalty : 1));
      const now = Date.now();
      const at = Math.max(now, next);
      next = at + gap;
      if(at > now) await sleep(at - now, signal);
    },
    slow(){ penalty = Math.min(penalty * 1.6, 4); },
    ok(){ penalty = Math.max(1, penalty * 0.93); },
  };
})();

const routeHealth = Object.fromEntries(ROUTES.map(r=>[r.id, {fails:0, deadUntil:0, lastOk:0}]));
function routeOrder(){
  const now = Date.now();
  let alive = ROUTES.filter(r => routeHealth[r.id].deadUntil <= now);
  if(!alive.length){ for(const r of ROUTES) routeHealth[r.id].deadUntil = 0; alive = ROUTES.slice(); }
  const direct = alive.filter(r=>r.direct);
  const proxies = alive.filter(r=>!r.direct).sort((a,b)=> routeHealth[b.id].lastOk - routeHealth[a.id].lastOk);
  return direct.concat(proxies);
}
function routeOk(r){ const s=routeHealth[r.id]; s.fails=0; s.lastOk=Date.now(); }
function routeFail(r, hard){
  const s = routeHealth[r.id];
  s.fails++;
  if(hard || s.fails>=2){ s.deadUntil = Date.now() + (r.direct ? 60000 : 180000); s.fails = 0; }
}
let lastRoute = "direct";

// A chave pessoal do NCBI nunca é enviada a proxies de terceiros.
function stripKey(u){ return u.replace(/&api_key=[^&]*/,""); }

async function attempt(route, url, signal, timeout, parse){
  await limiter.wait(signal, route.direct);
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  if(signal) signal.addEventListener("abort", onAbort, {once:true});
  let timedOut = false;
  const timer = setTimeout(()=>{ timedOut = true; ctl.abort(); }, timeout);
  try{
    const res = await fetch(route.wrap(route.direct ? url : stripKey(url)),
                            {signal:ctl.signal, cache:"no-store", credentials:"omit"});
    if(res.status===429) throw new NetErr("limite de consultas do NCBI (HTTP 429)", "rate");
    if(!res.ok){
      const st = res.status;
      if(route.direct && (st===400 || st===414)) throw new NetErr("NCBI recusou a consulta (HTTP "+st+")", "fatal");
      throw new NetErr("HTTP "+st, st>=500 ? "server" : "route");
    }
    const txt = await res.text();
    return parse(txt, route);
  }catch(e){
    if(signal && signal.aborted) throw abortErr();
    if(e instanceof NetErr) throw e;
    if(timedOut) throw new NetErr("tempo de resposta esgotado", "timeout");
    // TypeError "Failed to fetch": rede fora, domínio bloqueado ou 429 sem cabeçalho CORS
    throw new NetErr("falha de rede (" + (e && e.message || "Failed to fetch") + ")", "net");
  }finally{
    clearTimeout(timer);
    if(signal) signal.removeEventListener("abort", onAbort);
  }
}

async function fetchNCBI(url, {signal, timeout, parse}){
  let lastErr = null;
  for(const r of routeOrder()){
    let hard = false;
    for(let n=0; n<3; n++){
      try{
        const v = await attempt(r, url, signal, timeout, parse);
        routeOk(r); limiter.ok(); lastRoute = r.id;
        return v;
      }catch(e){
        if(e.kind==="abort" || e.kind==="fatal") throw e;
        lastErr = e;
        if(e.kind==="rate"){ if(r.direct) limiter.slow(); await sleep(1500 * (n+1), signal); continue; }
        if(n===0 && ((e.kind==="net" && r.direct) || e.kind==="server")){
          // 1 nova tentativa na mesma via: falhas transitórias (e, na via direta,
          // 429 sem cabeçalho CORS, que o navegador reporta como falha de rede)
          if(e.kind==="net") limiter.slow();
          await sleep(1000, signal); continue;
        }
        hard = (e.kind==="route");   // proxy recusou (403 etc.) ou devolveu lixo
        break;
      }
    }
    routeFail(r, hard);
  }
  throw lastErr || new NetErr("nenhuma via de acesso disponível", "net");
}

/* ---------- Parsers / validadores de resposta ---------- */
function rateOrGarbage(txt){
  const t = txt.trim();
  if(t.startsWith("{")){
    try{
      const o = JSON.parse(t);
      if(o && o.error) return new NetErr("NCBI: " + o.error, /rate|limit|exceed/i.test(o.error) ? "rate" : "server");
    }catch(e){}
  }
  if(/<ERROR>|Backend|temporarily unavailable|Service Unavailable/i.test(t.slice(0,2000)))
    return new NetErr("NCBI indisponível no momento", "server");
  return new NetErr("resposta inválida da via de acesso", "route");
}
function parseJSONResp(txt){
  const t = (txt||"").trim();
  if(!t.startsWith("{")) throw rateOrGarbage(t);
  let o;
  try{ o = JSON.parse(t); }catch(e){ throw new NetErr("JSON inválido", "route"); }
  if(o && o.error && !o.esearchresult && !o.result) throw rateOrGarbage(t);
  return o;
}
function parseSearchResp(txt){
  const o = parseJSONResp(txt);
  const r = o.esearchresult;
  if(!r) throw new NetErr("resposta sem esearchresult", "route");
  if(r.ERROR && !Array.isArray(r.idlist) && /backend|temporar|unavailable|timeout|try again/i.test(r.ERROR))
    throw new NetErr("NCBI: " + r.ERROR, "server");
  return r;
}
function parseSummaryResp(txt){
  const o = parseJSONResp(txt);
  if(!o.result) throw new NetErr("resposta sem result", "server");
  return o.result;
}
function parseMedlineResp(txt){
  const t = (txt||"").replace(/^﻿/,"");
  if(!t.trim()) return [];
  if(!/^PMID- /m.test(t)) throw rateOrGarbage(t);
  return parseMedline(t);
}

/* MEDLINE (texto): "TAG - valor", com linhas de continuação recuadas em 6 espaços. */
function parseMedline(txt){
  const recs = [];
  let cur = null, last = null;
  for(const line of txt.replace(/\r/g,"").split("\n")){
    if(!line.trim()){ last = null; continue; }
    const m = /^([A-Z][A-Z0-9]{1,3}) *- ?(.*)$/.exec(line);
    if(m){
      const tag = m[1], val = m[2];
      if(tag==="PMID"){ cur = {}; recs.push(cur); }
      if(!cur) continue;
      (cur[tag] || (cur[tag]=[])).push(val.trim());
      last = tag;
    }else if(cur && last && /^\s/.test(line)){
      const arr = cur[last];
      arr[arr.length-1] += " " + line.trim();
    }
  }
  return recs;
}

/* ---------- Datas ---------- */
// Aceita "2026 Oct 15", "2026 Nov", "2026 Nov-Dec", "2026 Fall", "2026/10/15 06:00", "20261015".
function parseLooseDate(s){
  if(!s) return 0;
  s = String(s).trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if(m) return Date.UTC(+m[1], +m[2]-1, +m[3]);
  m = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/.exec(s);
  if(m) return Date.UTC(+m[1], +m[2]-1, +m[3]);
  m = /^(\d{4})(?:\s+([A-Za-z]+))?(?:[\s-]+(\d{1,2}))?/.exec(s);
  if(m){
    const w = (m[2]||"").toLowerCase();
    let mon = MON_EN[w];
    if(mon==null) mon = MON_EN[w.slice(0,3)];
    if(mon==null) mon = 0;
    const d = (m[2] && m[3]) ? Math.min(31, Math.max(1, +m[3])) : 1;
    return Date.UTC(+m[1], mon, d);
  }
  return 0;
}
// Data exibida/ordenada: publicação eletrônica > data impressa (se não futura) > entrada no PubMed.
function pickDate(epub, print, entrez){
  const now = Date.now() + 86400000;
  if(epub) return epub;
  if(print && print <= now) return print;
  return entrez || print || 0;
}
function fmtDate(ts){
  if(!ts) return "—";
  const d = new Date(ts);
  return String(d.getUTCDate()).padStart(2,"0") + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear();
}

/* ---------- Normalização de registros ---------- */
function cleanTitle(s){
  return String(s||"").replace(/\s+/g," ").trim().replace(/\.$/,"");
}
// Títulos do esummary vêm com entidades/tags HTML. DOMParser não executa scripts
// nem handlers (ao contrário de innerHTML num elemento do documento).
const htmlParser = typeof DOMParser!=="undefined" ? new DOMParser() : null;
function decodeHTML(raw){
  if(!raw) return "";
  if(!htmlParser) return String(raw).replace(/<[^>]*>/g,"");
  const doc = htmlParser.parseFromString("<!doctype html><body>" + String(raw), "text/html");
  return doc.body ? (doc.body.textContent || "") : "";
}
function fmtAuthors(names){
  names = (names||[]).filter(Boolean);
  if(!names.length) return "";
  if(names.length<=2) return names.join(", ");
  return names[0] + " et al.";
}

// Tipo de publicação -> selo curto (o de maior prioridade)
const PTYPES = [
  [/^Retract(ed Publication|ion of Publication)$/i, "Retratação"],
  [/^Meta-Analysis$/i, "Meta-análise"],
  [/^Systematic Review$/i, "Revisão sistemática"],
  [/^(Practice )?Guideline$|^Consensus Development Conference/i, "Diretriz"],
  [/^Randomized Controlled Trial$/i, "ECR"],
  [/^Clinical Trial/i, "Ensaio clínico"],
  [/^Review$/i, "Revisão"],
  [/^Case Reports$/i, "Relato de caso"],
  [/^Editorial$/i, "Editorial"],
  [/^(Comment|Letter)$/i, "Comentário"],
];
function ptypeLabel(list){
  for(const [re, label] of PTYPES) if((list||[]).some(p=>re.test(p))) return label;
  return "";
}
function isErratum(list){ return (list||[]).some(p=>/^(Published )?Erratum$/i.test(p)); }

function recFromMedline(r){
  const one = k => (r[k] && r[k][0]) || "";
  const pmid = one("PMID");
  const title = cleanTitle((r.TI||[]).join(" ") || (r.BTI||[]).join(" ") || (r.VTI||[]).join(" "));
  if(!pmid || !title) return null;
  let doi = "";
  for(const v of (r.AID||[]).concat(r.LID||[])){ const m=/^(\S+)\s*\[doi\]/i.exec(v); if(m){ doi=m[1]; break; } }
  let entrez = 0;
  for(const v of (r.PHST||[])) if(/\[entrez\]/i.test(v)){ entrez = parseLooseDate(v); break; }
  if(!entrez) entrez = parseLooseDate(one("EDAT"));
  const print = parseLooseDate(one("DP"));
  const epub = parseLooseDate(one("DEP"));
  return {
    pmid, title,
    abstract: (r.AB||[]).join(" "),
    mesh: (r.MH||[]).map(x=>x.replace(/\*/g,"").split("/")[0].trim()),
    keywords: (r.OT||[]),
    authors: (r.AU||[]).length ? r.AU : (r.FAU||[]),
    journal: one("JT"), ta: one("TA"),
    year: (one("DP").match(/\d{4}/)||[""])[0],
    doi, pubtypes: r.PT||[],
    ts: pickDate(epub, print, entrez), ed: entrez,
  };
}
function recFromSummary(sum){
  if(!sum || !sum.uid || sum.error) return null;
  const title = cleanTitle(decodeHTML(sum.title));
  if(!title) return null;
  let doi = "";
  for(const a of (sum.articleids||[])) if(a.idtype==="doi"){ doi=a.value; break; }
  let entrez = 0;
  for(const hh of (sum.history||[])) if(hh.pubstatus==="entrez"){ entrez = parseLooseDate(hh.date); break; }
  return {
    pmid: String(sum.uid), title,
    abstract: "", mesh: [], keywords: [],
    authors: (sum.authors||[]).filter(a=>a.authtype==="Author" && a.name).map(a=>a.name),
    journal: sum.fulljournalname || "", ta: sum.source || "",
    year: ((sum.sortpubdate||sum.pubdate||"").match(/\d{4}/)||[""])[0],
    doi, pubtypes: sum.pubtype||[],
    ts: pickDate(parseLooseDate(sum.epubdate), parseLooseDate(sum.pubdate) || parseLooseDate(sum.sortpubdate), entrez), ed: entrez,
  };
}
function buildArticle(rec, j){
  const cls = classify(rec, j.hint);
  return {
    pmid: rec.pmid,
    title: rec.title,
    jta: j.ta,
    journal: rec.journal || j.name,
    authors: fmtAuthors(rec.authors),
    year: rec.year,
    doi: rec.doi,
    ts: rec.ts,
    ed: rec.ed || rec.ts,   // entrada no PubMed (filtro de janela)
    pt: ptypeLabel(rec.pubtypes),
    primary: cls.primary,
    tags: cls.tags,
    topics: cls.topics,
  };
}

/* ---------- Chamadas ao E-utilities ---------- */
function withKey(u){ const k = apiKey(); return k ? u + "&api_key=" + encodeURIComponent(k) : u; }
// edat = data de entrada no PubMed: é o que caracteriza "artigo novo" para um radar.
function esearchURL(ta, days, sorted, retmax){
  const term = '"' + ta + '"[ta]';
  return withKey(EUTILS + "esearch.fcgi?db=pubmed&retmode=json&retmax=" + (retmax || RETMAX_PER_JOURNAL) +
    "&datetype=edat&reldate=" + days + (sorted ? "&sort=pub_date" : "") +
    "&term=" + encodeURIComponent(term) + NCBI_ID);
}
async function esearchJournal(j, days, signal, retmax){
  let r = await fetchNCBI(esearchURL(j.ta, days, true, retmax), {signal, timeout:T_SEARCH, parse:parseSearchResp});
  if(!Array.isArray(r.idlist) && r.ERROR)       // parâmetro de ordenação recusado -> sem ordenação
    r = await fetchNCBI(esearchURL(j.ta, days, false, retmax), {signal, timeout:T_SEARCH, parse:parseSearchResp});
  if(!Array.isArray(r.idlist)) throw new NetErr(r.ERROR ? "NCBI: "+r.ERROR : "resposta sem lista de PMIDs", "server");
  return r.idlist.map(String);
}
// efetch MEDLINE traz título, resumo, MeSH e palavras-chave: base da classificação.
async function efetchBatch(ids, signal){
  const u = withKey(EUTILS + "efetch.fcgi?db=pubmed&rettype=medline&retmode=text&id=" + ids.join(",") + NCBI_ID);
  const recs = await fetchNCBI(u, {signal, timeout:T_FETCH, parse:parseMedlineResp});
  return recs.map(recFromMedline).filter(Boolean);
}
// Reserva: esummary (só título), caso o efetch falhe para um lote.
async function esummaryBatch(ids, signal){
  const u = withKey(EUTILS + "esummary.fcgi?db=pubmed&retmode=json&id=" + ids.join(",") + NCBI_ID);
  const res = await fetchNCBI(u, {signal, timeout:T_FETCH, parse:parseSummaryResp});
  return ids.map(id=>recFromSummary(res[id])).filter(Boolean);
}

async function pool(items, n, fn){
  let i = 0;
  const worker = async () => { while(i < items.length){ const idx = i++; await fn(items[idx], idx); } };
  await Promise.all(Array.from({length: Math.max(1, Math.min(n, items.length))}, worker));
}

/* Sincronização completa. Não mexe na interface: reporta via callbacks. */
async function syncFeed(days, signal, ui, opts){
  const retmax = opts && opts.retmax;
  const key = !!apiKey();
  const idToJ = new Map();
  const order = [];
  let okJ = 0, done = 0, lastErr = null;
  let failed = [];
  const total = JOURNALS.length;

  // Se nenhum dos primeiros periódicos responde, a rede/NCBI está fora: desiste
  // logo em vez de insistir com os 48 (o que levaria minutos até a mensagem de erro).
  let failCount = 0;
  const giveUp = () => okJ===0 && failCount>=3;
  const searchOne = async j => {
    if(giveUp()) return false;
    try{
      const ids = await esearchJournal(j, days, signal, retmax);
      okJ++;
      for(const id of ids) if(!idToJ.has(id)){ idToJ.set(id, j); order.push(id); }
      return true;
    }catch(e){
      if(e.kind==="abort") throw e;
      lastErr = e; failCount++;
      return false;
    }
  };

  await pool(JOURNALS, key ? 6 : 3, async j => {
    if(!(await searchOne(j))) failed.push(j);
    done++;
    ui.status("Consultando periódicos… " + done + "/" + total + (lastRoute!=="direct" ? " (via proxy)" : ""));
    ui.progress(0.55 * done / total);
  });
  // 2ª passada para os periódicos que falharam (falhas costumam ser transitórias)
  if(failed.length && okJ){
    await sleep(1500, signal);
    const retry = failed; failed = [];
    for(const j of retry){ if(!(await searchOne(j))) failed.push(j); }
  }
  if(!okJ){
    throw new NetErr("Nenhum periódico respondeu" + (lastErr ? " (" + lastErr.message + ")" : "") + ".", lastErr ? lastErr.kind : "net");
  }

  // Detalhes dos artigos, em lotes
  const batches = [];
  for(let i=0;i<order.length;i+=FETCH_BATCH) batches.push(order.slice(i,i+FETCH_BATCH));
  const recs = new Map();
  const built = new Map();   // pmid -> artigo classificado (evita reclassificar a cada lote)
  let bdone = 0, lost = 0, titleOnly = 0;
  const articlesSoFar = () => {
    const out = [];
    for(const id of order){
      const rec = recs.get(id);
      if(!rec || isErratum(rec.pubtypes)) continue;
      let a = built.get(id);
      if(!a){ a = buildArticle(rec, idToJ.get(id)); built.set(id, a); }
      out.push(a);
    }
    return out.sort((a,b)=> (b.ts - a.ts) || (+b.pmid - +a.pmid));
  };
  ui.status("Carregando artigos… 0/" + order.length);
  await pool(batches, key ? 3 : 2, async ids => {
    let got = null;
    for(let n=0; n<2 && !(got && got.length); n++){   // 2 tentativas antes de cair para "só título"
      try{ if(n) await sleep(2000, signal); got = await efetchBatch(ids, signal); }
      catch(e){ if(e.kind==="abort") throw e; lastErr = e; console.warn("[Radar Neuro] efetch falhou:", e.message); }
    }
    if(!got || !got.length){
      try{ got = await esummaryBatch(ids, signal); titleOnly += got.length; }
      catch(e){ if(e.kind==="abort") throw e; lastErr = e; got = []; }
    }
    const have = new Set();
    for(const r of got){ recs.set(r.pmid, r); have.add(r.pmid); }
    lost += ids.filter(id=>!have.has(id)).length;
    bdone++;
    ui.status("Carregando artigos… " + recs.size + "/" + order.length);
    ui.progress(0.55 + 0.45 * bdone / batches.length);
    try{ ui.partial(articlesSoFar()); }catch(e){ console.warn("[Radar Neuro] render parcial:", e); }
  });
  if(order.length && !recs.size){
    throw new NetErr("Os periódicos responderam, mas os detalhes dos artigos não puderam ser baixados" +
      (lastErr ? " (" + lastErr.message + ")" : "") + ".", lastErr ? lastErr.kind : "net");
  }
  return {
    articles: articlesSoFar(),
    loaded: okJ, total,
    failed: failed.map(j=>j.ta),
    lost, titleOnly,
  };
}

if(typeof module!=="undefined" && module.exports){
  module.exports = {JOURNALS, CHANNELS, DATA_VERSION, classify, syncFeed, parseMedline, recFromMedline, buildArticle, NetErr};
}
