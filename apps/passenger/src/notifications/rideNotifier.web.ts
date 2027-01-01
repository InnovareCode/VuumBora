/** Web é só para desenvolvimento: sem notificação do sistema. */
export const prepareRideNotifications = async (): Promise<void> => undefined;
export const showRideNotification = async (
  _kind: string,
  _text: { readonly title: string; readonly body: string },
  _imageUri?: string,
): Promise<void> => undefined;
export const clearRideNotification = async (): Promise<void> => undefined;
