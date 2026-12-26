"""One name for each skill or topic, so "sklearn" and "scikit-learn" are one node."""

from __future__ import annotations

import re

ALIASES: dict[str, tuple[str, ...]] = {
    "Azure Kubernetes Service": ("aks", "azure kubernetes service (aks)"),
    "LiteRT": ("litert (formerly tensorflow lite)", "tensorflow lite", "tflite"),
    "CI/CD": ("cicd", "ci cd", "continuous integration", "ci/cd pipelines", "ci/cd pipeline"),
    "MCP": ("model context protocol", "mcp (fastmcp)", "fastmcp", "mcp servers", "mcp server"),
    "RAG": ("retrieval augmented generation", "retrieval-augmented generation", "rag pipeline", "rag pipelines"),
    "Google Gemini": ("google gemini api", "gemini", "gemini api"),
    "Hugging Face": ("hugging face transformers", "huggingface", "transformers", "hugging face datasets"),
    "scikit-learn": ("sklearn", "scikit learn"),
    "JavaScript": ("javascript/node.js", "js", "html/javascript"),
    "Node.js": ("nodejs", "node.js (mcp servers)"),
    "React": ("react (front end)", "reactjs", "react.js"),
    "Next.js": ("nextjs",),
    "LoRA": ("lora/qlora", "lora/peft"),
    "Computer vision": (),
    "NLP": ("natural language processing",),
    "LLMs": ("llm", "large language models", "large language model", "local llms"),
    "LLM agents": ("agentic ai", "agentic", "ai agents", "multi-agent systems", "multi-llm agent", "multi-agent system", "llm agent"),
    "LLM evaluation": ("offline and online llm evaluation", "llm-as-judge", "llm evals", "llm application evaluation"),
    "TensorFlow": ("tensorflow/keras",),
    "C++": ("c++ (arduino)", "c++ (arduino/esp32)", "cpp"),
    "YOLO": ("yolov12", "yolov8", "ultralytics"),
    "Firebase": ("firebase realtime database",),
    "Azure DevOps": ("azure devops (repos, pipelines)",),
    "Microsoft Azure": ("microsoft azure (aks, devops)", "azure"),
    "GPU training": ("gpu training on a100 and t4",),
    "SQL": ("structured query language",),
    "Drift detection": ("drift detection (psi)",),
    "Feature flags": ("feature flags (flagsmith)", "feature flag"),
    "Prompt-injection guardrails": ("prompt guard", "prompt guards", "prompt injection", "prompt-injection guardrail", "prompt guardrails"),
    "GANs": ("gan", "generative adversarial networks"),
    "OpenCV": ("cv2",),
    "WHOIS": ("whois lookup", "whois lookups"),
    "Diffusion models": ("diffusion model",),
    "K-means": ("kmeans", "k-means clustering", "kmeans clustering"),
    "KNN": ("k-nearest neighbour", "k-nearest-neighbour", "k-nearest neighbor", "k-nearest-neighbor", "k-nearest neighbours", "k-nearest neighbors"),
}
# Using the one on the left is, by definition, using the ones on the right.
KIND_OF: dict[str, tuple[str, ...]] = {
    "Azure Kubernetes Service": ("Kubernetes", "Microsoft Azure"),
    "Azure DevOps": ("Microsoft Azure",),
    "GitHub Actions": ("CI/CD",),
    "PyTorch": ("Deep learning",),
    "PyTorch Lightning": ("PyTorch",),
    "TensorFlow": ("Deep learning",),
    "Keras": ("Deep learning",),
    "YOLO": ("Computer vision",),
    "SegFormer": ("Computer vision",),
    "OpenCV": ("Computer vision",),
    "DINOv2": ("Computer vision",),
    "U-Net": ("Computer vision",),
    "LoRA": ("LLM fine-tuning",),
    "QLoRA": ("LLM fine-tuning",),
    "PEFT": ("LLM fine-tuning",),
    "LLM fine-tuning": ("Fine-tuning",),
    "CrewAI": ("LLM agents",),
    "LangGraph": ("LLM agents",),
    "MCP": ("LLM agents",),
    "LLM agents": ("LLMs",),
    "Google Gemini": ("LLMs",),
    "Claude API": ("LLMs",),
    "Ollama": ("LLMs",),
    "Llama-2-7B": ("LLMs",),
    "DeepSeek-R1": ("LLMs",),
    "ESP32": ("Embedded systems",),
    "Arduino": ("Embedded systems",),
    "Raspberry Pi": ("Embedded systems",),
    "ATtiny85": ("Embedded systems",),
    "Bayesian A/B testing": ("A/B testing", "Bayesian analysis"),
    "Flagsmith": ("Feature flags",),
    "FastAPI": ("REST APIs",),
    "MySQL": ("SQL",),
    "SQLite": ("SQL",),
    "NLTK": ("NLP",),
    "Bag of words": ("NLP",),
    "TF-IDF": ("NLP",),
    "Random Forest": ("Ensembles",),
    "Gradient Boosting": ("Ensembles",),
}

_CANONICAL = {name.lower(): name for name in ALIASES} | {o: name for name, others in ALIASES.items() for o in others}


def canonical(name: str) -> str:
    name = re.sub(r"\s+", " ", name).strip(" .,")
    return _CANONICAL.get(name.lower(), name)


def key(name: str) -> str:
    """The same for small differences in case, hyphens and plurals."""
    flat = re.sub(r"[^a-z0-9+#]+", " ", canonical(name).lower()).strip()
    return " ".join(w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w for w in flat.split())


def split_list(text: str) -> list[str]:
    """Items of a comma list. Commas inside brackets do not split."""
    return [t.strip() for t in re.split(r",\s*(?![^()]*\))", text) if t.strip()]


def slug(name: str) -> str:
    text = name.lower().replace("c++", "cpp").replace("c#", "csharp").replace("+", "plus")
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")
