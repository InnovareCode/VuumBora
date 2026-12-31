/** Gravações da voz da navegação (`assets/sounds/navegacao`), uma por trecho de frase. */
import type { VoiceClip } from './guidance';
import em50 from '../../assets/sounds/navegacao/em-50.mp3';
import em100 from '../../assets/sounds/navegacao/em-100.mp3';
import em200 from '../../assets/sounds/navegacao/em-200.mp3';
import em300 from '../../assets/sounds/navegacao/em-300.mp3';
import em500 from '../../assets/sounds/navegacao/em-500.mp3';
import em1000 from '../../assets/sounds/navegacao/em-1000.mp3';
import vireDireita from '../../assets/sounds/navegacao/vire-direita.mp3';
import vireEsquerda from '../../assets/sounds/navegacao/vire-esquerda.mp3';
import mantenhaDireita from '../../assets/sounds/navegacao/mantenha-direita.mp3';
import mantenhaEsquerda from '../../assets/sounds/navegacao/mantenha-esquerda.mp3';
import retorno from '../../assets/sounds/navegacao/retorno.mp3';
import siga from '../../assets/sounds/navegacao/siga.mp3';
import rotatoria1 from '../../assets/sounds/navegacao/rotatoria-1.mp3';
import rotatoria2 from '../../assets/sounds/navegacao/rotatoria-2.mp3';
import rotatoria3 from '../../assets/sounds/navegacao/rotatoria-3.mp3';
import rotatoria4 from '../../assets/sounds/navegacao/rotatoria-4.mp3';
import chegouEmbarque from '../../assets/sounds/navegacao/chegou-embarque.mp3';
import chegouDestino from '../../assets/sounds/navegacao/chegou-destino.mp3';
import recalculando from '../../assets/sounds/navegacao/recalculando.mp3';

export const VOICE_CLIPS: Record<VoiceClip, number> = {
  'em-50': em50,
  'em-100': em100,
  'em-200': em200,
  'em-300': em300,
  'em-500': em500,
  'em-1000': em1000,
  'vire-direita': vireDireita,
  'vire-esquerda': vireEsquerda,
  'mantenha-direita': mantenhaDireita,
  'mantenha-esquerda': mantenhaEsquerda,
  retorno,
  siga,
  'rotatoria-1': rotatoria1,
  'rotatoria-2': rotatoria2,
  'rotatoria-3': rotatoria3,
  'rotatoria-4': rotatoria4,
  'chegou-embarque': chegouEmbarque,
  'chegou-destino': chegouDestino,
  recalculando,
};
