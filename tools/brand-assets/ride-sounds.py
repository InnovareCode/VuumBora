"""Sons da corrida nos dois apps, compostos aqui (sem amostra de terceiros). Mesmo timbre, dois desenhos que não se confundem:
corrida nova (motorista, feito para repetir) e motorista chegou (campainha, duas vezes).
O de corrida aceita (`corrida_aceita.wav`) NÃO sai daqui: é a voz "VuumBoraaaa" escolhida pelo dono em 30/12/2026.
Rodar da raiz do repositório: python tools/brand-assets/ride-sounds.py
"""
import subprocess
import wave
import numpy as np

RATE = 32_000
# (instante, frequência, queda): queda menor soa por mais tempo.
SOUNDS = {
    'apps/driver/assets/sounds/offer.wav': (2.0, [(0.00, 783.99, 7), (0.14, 987.77, 7), (0.28, 1174.66, 7), (0.70, 783.99, 7), (0.84, 987.77, 7), (0.98, 1567.98, 7)]),
    'apps/passenger/assets/sounds/motorista_chegou.wav': (1.9, [(0.00, 1174.66, 6), (0.18, 880.00, 5), (0.80, 1174.66, 6), (0.98, 880.00, 4)]),
}

for path, (seconds, notes) in SOUNDS.items():
    mix = np.zeros(int(RATE * seconds))
    for start, freq, decay in notes:
        length = min(0.9 if decay < 7 else 0.6, seconds - start)
        t = np.arange(int(RATE * length)) / RATE
        # Harmônicos ímpares: fura o barulho da rua e aparece em alto-falante pequeno, que não reproduz grave.
        tone = sum(np.sin(2 * np.pi * freq * k * t) * level for k, level in ((1, 1.0), (2, 0.35), (3, 0.45), (5, 0.12)))
        tone *= np.minimum(t / 0.006, 1) * np.exp(-t * decay) * np.minimum((length - t) / 0.03, 1)
        at = int(RATE * start)
        end = min(at + tone.size, mix.size)
        mix[at:end] += tone[: end - at]
    mix = np.tanh(mix / np.abs(mix).max() * 1.6)
    pcm = (mix / np.abs(mix).max() * 0.95 * 32767).astype('<i2')
    with wave.open(path, 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(pcm.tobytes())

# O aviso do sistema toca uma vez só: o mesmo toque emendado por 14 s, quase o prazo da oferta. MP3, que ocupa pouco no app.
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-stream_loop', '6', '-i', 'apps/driver/assets/sounds/offer.wav', '-b:a', '48k', 'apps/driver/assets/sounds/corrida_nova.mp3'], check=True)
