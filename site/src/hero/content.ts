import type { Story } from './story';

export const product = {
  "name": "Harness Detection",
  "logo": "/identity/logo.svg",
  "harness": "Codex",
  "headline": [
    "Find the tools",
    "on your machine."
  ],
  "intro": "See which coding tools are installed and where they live. Keep plugins up to date when a harness appears, moves or disappears.",
  "primary": {
    "label": "Install",
    "href": "#install"
  },
  "secondary": {
    "label": "Read docs",
    "href": "/docs"
  }
} as const;

export const stories = [
  {
    "key": "a",
    "index": 0,
    "title": "The walking fern",
    "summary": "Three local events tell the story of a Codex test install.",
    "cues": [
      {
        "at": 0,
        "speaker": "Claude",
        "text": "Did this desk just install something?"
      },
      {
        "at": 3,
        "speaker": "Watcher",
        "text": "Found Codex on this machine."
      },
      {
        "at": 5.7,
        "speaker": "Registry",
        "text": "Logged the change to its instructions."
      },
      {
        "at": 9,
        "speaker": "Dev",
        "text": "Removing the test installation now."
      },
      {
        "at": 11.7,
        "speaker": "Claude",
        "text": "Codex is gone. The fern is walking."
      }
    ],
    "dialogue": [
      "Why can’t I find Codex on this machine?",
      "Codex was installed and then removed.",
      "Did anything change between those two events?",
      "Yes. Its AGENTS.md instructions changed before Codex was removed."
    ]
  },
  {
    "key": "b",
    "index": 1,
    "title": "Roll call",
    "summary": "A scan finds Claude Code, Codex and Gemini CLI.",
    "cues": [
      {
        "at": 0,
        "speaker": "Dev",
        "text": "Are Claude Code, Codex and Gemini CLI here?"
      },
      {
        "at": 3,
        "speaker": "Scanner",
        "text": "Checking installed tools and versions."
      },
      {
        "at": 7,
        "speaker": "Registry",
        "text": "Saving all three IDs to the local registry."
      },
      {
        "at": 11,
        "speaker": "Dev",
        "text": "Three tools. One registry to read."
      }
    ],
    "dialogue": [
      "Are Claude Code, Codex and Gemini CLI installed here?",
      "Yes. All three are in the local registry.",
      "Which folder does Codex use for its settings?",
      "Codex uses the .codex folder in your home directory."
    ]
  },
  {
    "key": "c",
    "index": 2,
    "title": "The desk bell",
    "summary": "A bell rings when Codex instructions change in AGENTS.md.",
    "cues": [
      {
        "at": 0,
        "speaker": "Gemini",
        "text": "Which Codex instructions just changed?"
      },
      {
        "at": 2,
        "speaker": "Codex",
        "text": "I just updated the test instructions."
      },
      {
        "at": 4.5,
        "speaker": "Watcher",
        "text": "AGENTS.md changed. I logged the event."
      },
      {
        "at": 7,
        "speaker": "Subscriber",
        "text": "That’s the latest Codex event!"
      },
      {
        "at": 10,
        "speaker": "Gemini",
        "text": "One ping. Almost lost my coffee."
      }
    ],
    "dialogue": [
      "Which Codex instructions changed most recently?",
      "The latest change was in AGENTS.md.",
      "Is that the project file or my global file?",
      "Your global file. It’s in the .codex folder in your home directory."
    ]
  }
] as const satisfies readonly [Story, Story, Story];
