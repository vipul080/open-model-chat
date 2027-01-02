"""Writes a tiny GGUF model (70 KB) that only says nonsense, to test the engine without a download."""
import struct
import sys

DIM, FF, WORDS = 64, 128, ["<unk>", "<s>", "</s>"] + [f"<0x{i:02X}>" for i in range(256)]
TEMPLATE = "{% for m in messages %}{{ m.role }}: {{ m.content }}\n{% endfor %}assistant:"


def text(s):
    b = s.encode()
    return struct.pack("<Q", len(b)) + b


def write(path, arch="llama"):
    u32, f32 = lambda v: struct.pack("<II", 4, v), lambda v: struct.pack("<If", 6, v)
    string, array = lambda v: struct.pack("<I", 8) + text(v), lambda kind, n, data: struct.pack("<IIQ", 9, kind, n) + data
    n = len(WORDS)
    facts = {"general.architecture": string(arch), "general.name": string("Tiny"), f"{arch}.context_length": u32(32768), f"{arch}.embedding_length": u32(DIM), f"{arch}.block_count": u32(1),
             f"{arch}.feed_forward_length": u32(FF), f"{arch}.attention.head_count": u32(4), f"{arch}.attention.head_count_kv": u32(4), f"{arch}.attention.layer_norm_rms_epsilon": f32(1e-5),
             f"{arch}.rope.dimension_count": u32(DIM // 4), "tokenizer.ggml.model": string("llama"), "tokenizer.ggml.tokens": array(8, n, b"".join(map(text, WORDS))),
             "tokenizer.ggml.scores": array(6, n, struct.pack(f"<{n}f", *[0.0] * n)), "tokenizer.ggml.token_type": array(5, n, struct.pack(f"<{n}i", 2, 3, 3, *[6] * 256)),
             "tokenizer.ggml.bos_token_id": u32(1), "tokenizer.ggml.eos_token_id": u32(2), "tokenizer.chat_template": string(TEMPLATE)}
    shapes = {"token_embd.weight": (DIM, n), "output_norm.weight": (DIM,), "output.weight": (DIM, n), "blk.0.attn_norm.weight": (DIM,), "blk.0.ffn_norm.weight": (DIM,),
              **{f"blk.0.attn_{x}.weight": (DIM, DIM) for x in ("q", "k", "v", "output")}, "blk.0.ffn_gate.weight": (DIM, FF), "blk.0.ffn_up.weight": (DIM, FF), "blk.0.ffn_down.weight": (FF, DIM)}
    out, data = struct.pack("<IIQQ", 0x46554747, 3, len(shapes), len(facts)), b""
    for k, v in facts.items():
        out += text(k) + v
    for k, dims in shapes.items():
        out += text(k) + struct.pack("<I", len(dims)) + b"".join(struct.pack("<Q", d) for d in dims) + struct.pack("<IQ", 0, len(data))
        size = dims[0] * (dims[1] if len(dims) > 1 else 1)
        data += struct.pack(f"<{size}f", *[1.0 if "norm" in k else 0.0] * size)
        data += b"\0" * (-len(data) % 32)
    with open(path, "wb") as f:
        f.write(out + b"\0" * (-len(out) % 32) + data)


if __name__ == "__main__":
    write(sys.argv[1])
