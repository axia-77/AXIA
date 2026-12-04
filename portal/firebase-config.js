// Configuração do Firebase do portal da Axia (projeto "axia-portal", conta contato@axiasuporte.com.br).
// Estes valores são públicos por natureza (ficam no navegador); a segurança vem das regras do Firestore
// e da lista de domínios autorizados no Firebase Authentication.
// Preencha com os dados de Configurações do projeto > Seus apps > App da Web.
export const firebaseConfig = {
  apiKey: "AIzaSyCsrERYytM4fnt98Cgzf0sHrnQJrdnNygk",
  authDomain: "axia-portal.firebaseapp.com",
  projectId: "axia-portal",
  storageBucket: "axia-portal.firebasestorage.app",
  messagingSenderId: "654489864252",
  appId: "1:654489864252:web:279adec11b9fc5237d9b39"
};

// WhatsApp da Axia para o botão "Precisa de ajuda?" e para quem ainda não tem acesso.
export const WHATSAPP = "5511930885099";

// Robô Axia Monitor (Apps Script): recebe a telemetria dos sistemas e faz a administração de acessos
// (criar conta com senha inicial, trocar senha, ativar/desativar) pedida pela tela Configurações.
export const ROBO_URL = "https://script.google.com/macros/s/AKfycbwe4xOd4-lwBvHRjylPP_2syLPLq0-lF_Mmpoqr6NjwKUtHT25EBPFFo2YN7-Ox3nE8/exec";
