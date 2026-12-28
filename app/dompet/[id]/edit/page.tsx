"use client";

import { useParams, useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import PosForm from "@/components/PosForm";
import { useApp } from "@/lib/store";

export default function EditPosPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { posList, isLoading, updatePos } = useApp();
  const pos = posList.find((item) => item.id === id);

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.replace("/dompet");
  };

  return (
    <main className="page active">
      <PageHeader title="Edit Detail Pos" onBack={goBack} />
      <div className="mx-auto max-w-xl px-4 pt-5 pb-32">
        {pos ? (
          <PosForm
            key={pos.id}
            pos={pos}
            onClose={goBack}
            onSave={(...values) => updatePos(pos.id, ...values)}
          />
        ) : (
          <p role="status">{isLoading ? "Memuat pos..." : "Pos tidak ditemukan."}</p>
        )}
      </div>
    </main>
  );
}
