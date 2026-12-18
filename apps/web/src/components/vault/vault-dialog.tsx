'use client';

// Diálogo do cofre que muda com a largura (W7 do plano do web, M4 do plano do celular): modal pequeno no desktop, folha de baixo no celular. É o "Destrancar", a
// regra do site e as senhas anteriores; o conteúdo é o mesmo nas duas formas, só a moldura troca.
import type { ReactNode } from 'react';
import { BottomSheet, BottomSheetContent, SheetHeader } from '@/components/ui/bottom-sheet';
import { Modal, ModalContent } from '@/components/ui/modal';
import { useMediaQuery } from '@/lib/use-media-query';

export function VaultDialog({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode }) {
  const desktop = useMediaQuery('(min-width: 768px)');
  if (desktop) {
    return (
      <Modal open={open} onOpenChange={onOpenChange}>
        <ModalContent title={title} description={description}>
          <div className="mt-5">{children}</div>
        </ModalContent>
      </Modal>
    );
  }
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange}>
      <BottomSheetContent title={title}>
        <SheetHeader title={title} description={description} />
        <div className="overflow-y-auto px-4 pb-4 pt-2">{children}</div>
      </BottomSheetContent>
    </BottomSheet>
  );
}
