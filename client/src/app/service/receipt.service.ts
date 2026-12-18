import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../environment';
import { Receipt, ReceiptItem } from '../model/receipt';

export interface OllamaHealthStatus {
  reachable: boolean;
  apiUrl: string;
  model: string;
  message: string;
}

export interface ReceiptAnalysisJobView {
  jobId: string;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  stage: string;
  result?: {
    storeName: string;
    subtotalBeforeTaxes?: number | null;
    totalReceiptTaxes: number;
    receiptReportedItemCount?: number | null;
    items: ReceiptItem[];
  } | null;
  errorMessage?: string | null;
  elapsedSeconds: number;
}

@Injectable({
  providedIn: 'root',
})
export class ReceiptService {
  readonly baseUrl: string = `${environment.apiUrl}api/receipts`;

  constructor(private http: HttpClient) {}

  getAiHealth(): Observable<OllamaHealthStatus> {
    return this.http.get<OllamaHealthStatus>(`${this.baseUrl}/ai-health`);
  }

  startAsyncAnalysis(file: File | Blob, filename = 'receipt.jpg'): Observable<{ jobId: string }> {
    const formData = new FormData();
    formData.append('file', file, filename);
    return this.http.post<{ jobId: string }>(`${this.baseUrl}/analyze-async`, formData);
  }

  getAnalysisStatus(jobId: string): Observable<ReceiptAnalysisJobView> {
    return this.http.get<ReceiptAnalysisJobView>(`${this.baseUrl}/analyze-status/${jobId}`);
  }

  analyzeReceipt(file: File): Observable<ReceiptItem[]> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<ReceiptItem[]>(`${this.baseUrl}/analyze`, formData);
  }

  saveReceipt(receipt: Receipt): Observable<Receipt> {
    return this.http.post<Receipt>(`${this.baseUrl}`, receipt);
  }

  getAllReceipts(): Observable<Receipt[]> {
    return this.http.get<Receipt[]>(this.baseUrl);
  }

  deleteDraft(id: number): Observable<void> {
    return this.http.delete<void>(this.baseUrl + '/' + id);
  }

  updateReceipt(id: number, receipt: Receipt): Observable<Receipt> {
    if (receipt.status === 'COMPLETED') {
      return this.http.put<Receipt>(this.baseUrl + '/' + id + '/confirm', receipt);
    }
    return this.http.put<Receipt>(`${this.baseUrl}/${id}`, receipt);
  }
}
