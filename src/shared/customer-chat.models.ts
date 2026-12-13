export interface CustomerChatMessage {
  id: string;
  text: string;
  sender: 'client' | 'manager';
  status: 'sending' | 'sent' | 'rejected' | 'uncertain' | 'received';
  createdAt: string;
}
