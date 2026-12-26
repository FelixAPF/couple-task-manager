import { DecimalInputDirective } from './shared/decimal-input.directive';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { TableModule } from 'primeng/table';
import { SplitButton } from 'primeng/splitbutton';
import { Toast } from 'primeng/toast';
import { Card } from 'primeng/card';
import { DatePickerModule } from 'primeng/datepicker';
import { FluidModule } from 'primeng/fluid';
import { DialogService, DynamicDialogModule } from 'primeng/dynamicdialog';
import { StepperModule } from 'primeng/stepper';
import { AccordionModule } from 'primeng/accordion';
import { RadioButtonModule } from 'primeng/radiobutton';
import { CheckboxModule } from 'primeng/checkbox';
import { SelectModule } from 'primeng/select';
import { MessageModule } from 'primeng/message';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { TooltipModule } from 'primeng/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { InputGroupModule } from 'primeng/inputgroup';
import { InputGroupAddonModule } from 'primeng/inputgroupaddon';
import { InputTextModule } from 'primeng/inputtext';
import { TextareaModule, Textarea } from 'primeng/textarea';
import { AutoCompleteModule } from 'primeng/autocomplete';
import { BadgeModule } from 'primeng/badge';
import { SelectButtonModule } from 'primeng/selectbutton';
import { FieldsetModule } from 'primeng/fieldset';
import { ToolbarModule } from 'primeng/toolbar';
import { AvatarModule } from 'primeng/avatar';
import { RouterModule } from '@angular/router';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { TagModule } from 'primeng/tag';
import { FileUploadModule } from 'primeng/fileupload';
import { PasswordModule } from 'primeng/password';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { KnobModule } from 'primeng/knob';
import { ToastModule } from 'primeng/toast';
import { ColorPickerModule } from 'primeng/colorpicker';
import { RatingModule } from 'primeng/rating';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { ClipboardModule } from '@angular/cdk/clipboard';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { MenuModule } from 'primeng/menu';
import { TabsModule } from 'primeng/tabs';
import { PickListModule } from 'primeng/picklist';
import { PrivateImagePipe } from './shared/pipes/private-image.pipe';
import { ThumbUrlPipe } from './shared/pipes/thumb-url.pipe';

@NgModule({
  declarations: [],
  imports: [
    CommonModule,
    MenuModule,
    ColorPickerModule,
    ToastModule,
    ToggleSwitchModule,
    PickListModule,
    DatePickerModule,
    KnobModule,
    AvatarModule,
    RatingModule,
    TabsModule,
    InputNumberModule,
    DecimalInputDirective,
    DialogModule,
    SelectModule,
    ClipboardModule,
    PasswordModule,
    FileUploadModule,
    FontAwesomeModule,
    ProgressSpinnerModule,
    TagModule,
    ToolbarModule,
    Textarea,
    FieldsetModule,
    SelectButtonModule,
    TooltipModule,
    BadgeModule,
    AutoCompleteModule,
    InputTextModule,
    TextareaModule,
    MessageModule,
    ConfirmDialogModule,
    InputGroupModule,
    InputGroupAddonModule,
    TranslateModule,
    IconField,
    InputIcon,
    AccordionModule,
    CheckboxModule,
    StepperModule,
    RadioButtonModule,
    FluidModule,
    Card,
    Toast,
    SplitButton,
    TableModule,
    RouterModule,
    ButtonModule,
    ThumbUrlPipe,
    PrivateImagePipe,
  ],
  exports: [
    CommonModule,
    MenuModule,
    ColorPickerModule,
    ToastModule,
    ToggleSwitchModule,
    PickListModule,
    DatePickerModule,
    KnobModule,
    AvatarModule,
    RatingModule,
    TabsModule,
    InputNumberModule,
    DecimalInputDirective,
    DialogModule,
    SelectModule,
    ClipboardModule,
    PasswordModule,
    FileUploadModule,
    FontAwesomeModule,
    ProgressSpinnerModule,
    TagModule,
    ToolbarModule,
    Textarea,
    FieldsetModule,
    SelectButtonModule,
    TooltipModule,
    BadgeModule,
    AutoCompleteModule,
    MessageModule,
    InputTextModule,
    TextareaModule,
    TranslateModule,
    InputGroupModule,
    InputGroupAddonModule,
    ConfirmDialogModule,
    IconField,
    InputIcon,
    AccordionModule,
    CheckboxModule,
    StepperModule,
    RadioButtonModule,
    FluidModule,
    Card,
    Toast,
    SplitButton,
    TableModule,
    RouterModule,
    ButtonModule,
    ThumbUrlPipe,
    PrivateImagePipe,
  ],
})
export class SharedModule {}
